SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Archive, delete and leave a trip (package T3).
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. ARCHIVE (reversible). An organiser or site admin archives a trip (set_trip_archived). It stays readable, but nothing in it can be added or changed: one trigger, guard_archived_trip, sits on every
--      trip table. The only things still allowed: confirming (or disputing) a payment already marked as paid, leaving the trip or removing someone, switching an invite link off, changing a role, hiding it,
--      muting its emails, and the system's own housekeeping (exchange rates). The reminder engine and notice functions skip archived trips (they are redeployed with this).
--   2. HIDE (reversible, one person). set_trip_hidden puts a FINISHED (or archived) trip away from that person's own list only (trip_participants.hidden_at).
--   3. LEAVE. leave_trip: only with no balance (the same shared ledger and frozen-trip tolerance as "remove a person"), no payment in progress, and never the last organiser. trip_leave_check says what is
--      in the way. Leaving is the same removal the organiser does (reply "cancelled", place freed), plus trip_participants.left_at so that person can come back through a live invite link.
--      Removing anybody (leaving included) now releases their unfinished to-dos.
--      leave_all_trips() leaves every trip that allows it (for account deletion, package T4).
--   4. DELETE (permanent). Only delete_trip: the creator (still an organiser) or a site admin, the trip's name typed, and only when the trip has no money (expenses, payments, carried balances) OR nobody
--      but the creator was ever on it. A site admin may override the money rule for a trip whose every person is a test account (users.is_test, set only by a site admin) or that admin.
--      A balance carried from this trip into another one always blocks. The table-level DELETE on trips is closed to the app.
--   5. FILES. Receipt files used only by a deleted trip are listed in storage_cleanup_queue; the hourly job removes them through the storage API.
--
-- THE ARCHIVE GUARD IS CHEAP AND CAN BE SWITCHED OFF. While no trip is archived it reads one row and probes one empty index, then lets the write through (no counter to keep: the index is the truth,
--   so two people archiving at once cannot leave it wrong). One statement turns the whole guard off, taking no lock on the guarded tables (ready to run:
--   supabase/rehearsal/20261223110000_archive_guard_OFF.sql):   UPDATE public.archive_guard_switch SET enabled = false;      (archived trips become editable; set it true again to restore)
--
-- WHAT IS NEVER BLOCKED on an archived trip: cron jobs and the SQL editor; the service role (except adding people and receipt claims, which is what public links do; it may still lapse a waitlist offer);
--   history, activity and notification rows; leaving and removing; deleting the trip.
-- ESCAPE HATCH for a database function that must write on an archived trip (account deletion is one): inside a SECURITY DEFINER function, for this transaction only, and put back what was there:
--       v_prev := coalesce(current_setting('app.trip_lifecycle', true), '');
--       PERFORM set_config('app.trip_lifecycle', '1', true);
--       ... the writes ...
--       PERFORM set_config('app.trip_lifecycle', v_prev, true);
--   The API gives a signed-in person no way to run SET or set_config, so only the database's own functions can set it. set_trip_archived, _do_leave and delete_trip restore the value they found.
--
-- conditional_date: live has CHECK (conditional_date >= CURRENT_DATE - 1) on trip_participants, re-checked on EVERY update of the row, so a reply whose date has passed made Hide, Leave and account
--   deletion fail with a raw constraint error. The same rule now applies only when a signed-in person writes the date (same error code and name, so old screens answer as before).
--
-- BACKWARD COMPATIBLE: new columns, tables and functions; my_dashboard gains a "hidden" field and counts less for archived / hidden trips. The deployed front end never deletes a trip row.
-- DEPENDS ON: every 20261222 migration (my_dashboard, join_trip_via_link, the membership helpers, the last-organiser rule).
-- ROLLBACK: supabase/rehearsal/20261223110000_trip_lifecycle_rollback.sql. RE-RUNNABLE. Safe to paste inside begin; ... commit;.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO v_missing FROM unnest(ARRAY['trips', 'users', 'trip_participants', 'invitations', 'invitation_redemptions', 'expenses', 'expense_history', 'settlements', 'activity_feed']) AS t
  WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'trip lifecycle migration: these tables are missing (%); this is not the expected database', v_missing;
  END IF;
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY['public.is_admin(uuid)', 'public.is_trip_organizer(uuid,uuid)', 'public._assert_active_manager(uuid,uuid)', 'public.my_dashboard()',
    'public.trip_participant_balance_minor(uuid,uuid)', 'public.join_trip_via_link(text,uuid)', 'public.guard_participant_self_update()', 'public.invitation_code_locked_out(text)']) AS s
  WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'trip lifecycle migration: these functions are missing (are the 20261222 migrations applied?): %', v_missing;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns and the file clean-up list
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS archived_by uuid;
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS hidden_at timestamptz;
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS left_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.trips.archived_at IS 'Archived by an organiser: read-only, no reminders, in everyone''s Archived list. Written only by set_trip_archived.';
COMMENT ON COLUMN public.trip_participants.hidden_at IS 'This person hid the (finished) trip from their own list.';
COMMENT ON COLUMN public.trip_participants.left_at IS 'This person left on their own (not removed): they may come back through a live invite link.';
COMMENT ON COLUMN public.users.is_test IS 'A test account, set only by a site admin. A trip with only test accounts may be deleted by a site admin even when it holds money rows.';

CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket      text        NOT NULL,
  path        text        NOT NULL,
  reason      text        NOT NULL,
  source_trip uuid,
  attempts    integer     NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  done_at     timestamptz,
  UNIQUE (bucket, path)
);
ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.storage_cleanup_queue IS 'Stored files to remove through the storage API (the database may not delete them itself). Filled by delete_trip, emptied by the hourly auto-chase job. source_trip is deliberately not called trip_id.';
REVOKE ALL ON TABLE public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.storage_cleanup_queue TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Who may write the new columns
-- ---------------------------------------------------------------------------------------------------------------------
-- app.trip_lifecycle = '1' is set, for one transaction, only by the functions below (the API gives nobody a way to set it).
CREATE OR REPLACE FUNCTION public.guard_user_test_flag()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.is_admin(auth.uid()), false) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.is_test := false; ELSE NEW.is_test := OLD.is_test; END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_user_test_flag ON public.users;
CREATE TRIGGER guard_user_test_flag BEFORE INSERT OR UPDATE OF is_test ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_user_test_flag();

CREATE OR REPLACE FUNCTION public.guard_participant_lifecycle_columns()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND coalesce(current_setting('app.trip_lifecycle', true), '') <> '1' THEN
    IF TG_OP = 'INSERT' THEN NEW.left_at := NULL; ELSE NEW.left_at := OLD.left_at; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.active IS TRUE AND OLD.active IS NOT TRUE THEN
    NEW.left_at := NULL;      -- back on the trip: a fresh start, in their list again
    NEW.hidden_at := NULL;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_participant_lifecycle_columns ON public.trip_participants;
CREATE TRIGGER guard_participant_lifecycle_columns BEFORE INSERT OR UPDATE ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION public.guard_participant_lifecycle_columns();

-- The rule "a condition cannot be dated in the past", applied when a PERSON sets the date, not every time anything else about an old reply changes (see the header). The system is not held to it.
CREATE OR REPLACE FUNCTION public.guard_conditional_date()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.conditional_date < CURRENT_DATE - 1 AND (TG_OP = 'INSERT' OR NEW.conditional_date IS DISTINCT FROM OLD.conditional_date) THEN
    RAISE EXCEPTION 'new row for relation "trip_participants" violates check constraint "conditional_date_future"' USING ERRCODE = '23514', CONSTRAINT = 'conditional_date_future';
  END IF;
  RETURN NEW;
END
$$;
ALTER TABLE public.trip_participants DROP CONSTRAINT IF EXISTS conditional_date_future;
DROP TRIGGER IF EXISTS guard_conditional_date ON public.trip_participants;
CREATE TRIGGER guard_conditional_date BEFORE INSERT OR UPDATE OF conditional_date ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION public.guard_conditional_date();

-- An organiser who removes somebody who had already LEFT turns "left" into "removed": a live invite link no longer lets them back in.
CREATE OR REPLACE FUNCTION public.guard_removal_of_leaver()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> OLD.user_id AND coalesce(current_setting('app.trip_lifecycle', true), '') <> '1'
     AND (public.is_trip_organizer(OLD.trip_id, auth.uid()) OR public.is_admin(auth.uid())) THEN
    NEW.left_at := NULL;
  END IF;
  RETURN NEW;
END
$$;
-- fires after guard_participant_lifecycle_columns (name order), which puts left_at back for every other writer
DROP TRIGGER IF EXISTS guard_removal_of_leaver ON public.trip_participants;
CREATE TRIGGER guard_removal_of_leaver BEFORE UPDATE OF active ON public.trip_participants
  FOR EACH ROW WHEN (OLD.left_at IS NOT NULL AND NEW.active IS NOT TRUE) EXECUTE FUNCTION public.guard_removal_of_leaver();

-- Anybody taken off a trip (left or removed) gives back their unfinished to-dos.
CREATE OR REPLACE FUNCTION public.release_todos_of_former_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
BEGIN
  IF to_regclass('public.trip_actions') IS NOT NULL THEN
    PERFORM set_config('app.trip_lifecycle', '1', true);
    UPDATE public.trip_actions SET assigned_to = NULL WHERE trip_id = OLD.trip_id AND assigned_to = OLD.user_id AND completed_at IS NULL;
    PERFORM set_config('app.trip_lifecycle', v_prev, true);
  END IF;
  RETURN NULL;
END
$$;
DROP TRIGGER IF EXISTS release_todos_of_former_member ON public.trip_participants;
CREATE TRIGGER release_todos_of_former_member AFTER UPDATE OF active ON public.trip_participants
  FOR EACH ROW WHEN (OLD.active IS TRUE AND NEW.active IS NOT TRUE) EXECUTE FUNCTION public.release_todos_of_former_member();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Archived trips are read-only
-- ---------------------------------------------------------------------------------------------------------------------
-- The off switch: one row, read by the trigger on every signed-in write. No client can read or change it.
CREATE TABLE IF NOT EXISTS public.archive_guard_switch (
  id      boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT true
);
INSERT INTO public.archive_guard_switch (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.archive_guard_switch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.archive_guard_switch FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.archive_guard_switch TO service_role;
COMMENT ON TABLE public.archive_guard_switch IS 'UPDATE public.archive_guard_switch SET enabled = false; switches the archived-trip guard off (archived trips become editable).';
-- "is any trip archived?" costs one look at an empty index
CREATE INDEX IF NOT EXISTS trips_archived_idx ON public.trips (id) WHERE archived_at IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_archived_trip()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_row jsonb;
  v_old jsonb;
  v_trips uuid[] := ARRAY[]::uuid[];
  v_trip uuid;
  v_on boolean;
  v_any boolean;
BEGIN
  IF coalesce(current_setting('app.trip_lifecycle', true), '') = '1' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  -- The system (cron, SQL editor, service role: exchange rates, account clean-up) is not blocked, except that even it may not add people or claims (public links).
  IF auth.uid() IS NULL AND NOT (coalesce(auth.role(), '') IN ('anon', 'service_role') AND TG_TABLE_NAME IN ('trip_participants', 'expense_item_claims', 'expense_claim_responses')) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  -- FAST EXIT. The switch is off, or nobody has archived anything: nothing below runs.
  SELECT coalesce((SELECT s.enabled FROM public.archive_guard_switch s), true), EXISTS (SELECT 1 FROM public.trips t WHERE t.archived_at IS NOT NULL) INTO v_on, v_any;
  IF NOT v_on THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'trips' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.archived_at := NULL;
      NEW.archived_by := NULL;
      RETURN NEW;
    END IF;
    IF NEW.archived_at IS DISTINCT FROM OLD.archived_at OR NEW.archived_by IS DISTINCT FROM OLD.archived_by THEN
      RAISE EXCEPTION 'Archive and unarchive a trip from its menu.' USING ERRCODE = 'P0001', HINT = 'use_rpc';
    END IF;
  END IF;
  IF NOT v_any THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_row := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  v_old := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END;

  IF TG_TABLE_NAME = 'trips' THEN
    v_trips := ARRAY[OLD.id];
  ELSIF v_row ? 'trip_id' THEN
    v_trips := ARRAY[(v_row ->> 'trip_id')::uuid, (v_row ->> 'source_trip_id')::uuid, (v_old ->> 'trip_id')::uuid];
  ELSIF v_row ->> 'expense_id' IS NOT NULL THEN
    SELECT ARRAY[e.trip_id] INTO v_trips FROM public.expenses e WHERE e.id = (v_row ->> 'expense_id')::uuid;
  ELSIF v_row ->> 'section_id' IS NOT NULL THEN
    EXECUTE 'SELECT ARRAY[s.trip_id] FROM public.planning_sections s WHERE s.id = $1' INTO v_trips USING (v_row ->> 'section_id')::uuid;
  ELSIF v_row ->> 'option_id' IS NOT NULL THEN
    EXECUTE 'SELECT ARRAY[s.trip_id] FROM public.options o JOIN public.planning_sections s ON s.id = o.section_id WHERE o.id = $1' INTO v_trips USING (v_row ->> 'option_id')::uuid;
  END IF;

  -- a trip that is being deleted (its row is already gone: this is the cascade) is never archived
  SELECT t.id INTO v_trip FROM public.trips t WHERE t.id = ANY (coalesce(v_trips, ARRAY[]::uuid[])) AND t.archived_at IS NOT NULL LIMIT 1;
  IF v_trip IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF TG_TABLE_NAME = 'settlements' AND TG_OP = 'UPDATE' THEN
    IF v_old ->> 'status' = 'marked_paid' AND (v_old -> 'amount') = (v_row -> 'amount') AND (v_old -> 'currency') IS NOT DISTINCT FROM (v_row -> 'currency') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'trip_participants' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'UPDATE' AND (
         (v_row ->> 'active')::boolean IS NOT TRUE
         OR ((v_old ->> 'active')::boolean IS TRUE
             AND (v_old ->> 'confirmation_status') IS NOT DISTINCT FROM (v_row ->> 'confirmation_status')
             AND (v_row ->> 'waitlist_offer_expires_at' IS NULL OR (v_row -> 'waitlist_offer_expires_at') IS NOT DISTINCT FROM (v_old -> 'waitlist_offer_expires_at')))) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME IN ('invitations', 'trip_chat_messages', 'trip_chat_threads', 'calendar_feed_links') AND TG_OP <> 'INSERT' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;   -- switching a link off (invite or calendar), tidying a chat
  END IF;

  RAISE EXCEPTION 'This trip is archived, so it can''t be changed. An organiser can unarchive it from the trip menu.' USING ERRCODE = 'P0001', HINT = 'archived';
END
$$;

-- NOT under the archive rule, on purpose: activity_feed (and expense_history, notifications, job_runs). They are the record of what happened, written by the things that are still allowed on an
-- archived trip (archive and unarchive, leaving, removing, confirming a payment, and the settle-on-behalf line the app adds afterwards). Nothing in them changes the trip.
-- "aa_": fires before the other BEFORE triggers, so it judges what the caller asked for.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trips', 'trip_participants', 'invitations', 'expenses', 'expense_line_items', 'expense_item_claims', 'expense_claim_responses', 'expense_splits', 'expense_allocation_links',
    'settlements', 'settlement_carryovers', 'planning_sections', 'options', 'option_votes', 'selections', 'question_passes', 'comments', 'reactions', 'places', 'bookings', 'trip_timeline_events',
    'trip_actions', 'trip_action_completions', 'trip_checklists', 'trip_notes', 'trip_chat_messages', 'trip_chat_threads', 'trip_chat_settings', 'ai_proposals', 'chat_actions', 'calendar_feed_links'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      RAISE NOTICE 'trip lifecycle: table % is not here, no archive guard on it', t;
      CONTINUE;
    END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS aa_guard_archived_trip ON public.%I', t);
    EXECUTE format('CREATE TRIGGER aa_guard_archived_trip BEFORE %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_archived_trip()',
                   CASE WHEN t = 'trips' THEN 'INSERT OR UPDATE' ELSE 'INSERT OR UPDATE OR DELETE' END, t);
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.set_trip_archived(p_trip_id uuid, p_archived boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text;
  v_was timestamptz;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
BEGIN
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  SELECT t.name, t.archived_at INTO v_name, v_was FROM public.trips t WHERE t.id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF (v_was IS NOT NULL) = coalesce(p_archived, false) THEN
    RETURN jsonb_build_object('archived', v_was IS NOT NULL, 'changed', false);
  END IF;
  PERFORM set_config('app.trip_lifecycle', '1', true);
  UPDATE public.trips SET archived_at = CASE WHEN p_archived THEN now() END, archived_by = CASE WHEN p_archived THEN v_uid END WHERE id = p_trip_id;
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, CASE WHEN p_archived THEN 'trip_archived' ELSE 'trip_unarchived' END, jsonb_build_object('type', 'trip', 'id', p_trip_id, 'label', v_name), '{}'::jsonb);
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN jsonb_build_object('archived', coalesce(p_archived, false), 'changed', true);
END
$$;

CREATE OR REPLACE FUNCTION public.set_trip_hidden(p_trip_id uuid, p_hidden boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_finished boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  SELECT t.archived_at IS NOT NULL OR t.status::text = 'trip_completed' OR t.end_date < (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date
    INTO v_finished FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid AND tp.active) THEN
    RAISE EXCEPTION 'You are not on this trip.' USING ERRCODE = '42501', HINT = 'not_on_trip';
  END IF;
  IF coalesce(p_hidden, false) AND v_finished IS NOT TRUE THEN
    RAISE EXCEPTION 'You can hide a trip once it has finished.' USING ERRCODE = 'P0001', HINT = 'not_finished';
  END IF;
  UPDATE public.trip_participants SET hidden_at = CASE WHEN p_hidden THEN now() END WHERE trip_id = p_trip_id AND user_id = v_uid;
  RETURN jsonb_build_object('hidden', coalesce(p_hidden, false));
END
$$;

-- The public claim link (no sign-in) asks this view what is open before it writes anything: an archived trip is now a plain "closed, because archived" (as a frozen one already is),
-- instead of the guard's error reaching the page as a failure. The body of 20261126090000 plus that one line.
CREATE OR REPLACE FUNCTION public._receipt_claim_view(p_expense_id uuid, p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_exp public.expenses;
  v_trip_name text;
  v_frozen boolean;
  v_notices boolean;
  v_pw numeric;
  v_digits integer;
  v_tagged uuid[];
  v_resp text;
  v_reason text;
  v_mine jsonb;
  v_avail jsonb;
  v_my_total numeric;
  v_my_left numeric;
  v_unclaimed_minor bigint;
BEGIN
  SELECT * INTO v_exp FROM public.expenses WHERE id = p_expense_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT t.name, t.settlement_snapshot IS NOT NULL, t.receipt_notices_enabled INTO v_trip_name, v_frozen, v_notices FROM public.trips t WHERE t.id = v_exp.trip_id;
  v_pw := power(10::numeric, public.currency_exponent(v_exp.currency));
  v_digits := public.currency_exponent(v_exp.currency);
  v_tagged := public._receipt_tagged(p_expense_id);
  SELECT r.response INTO v_resp FROM public.expense_claim_responses r WHERE r.expense_id = p_expense_id AND r.user_id = p_uid;
  v_reason := CASE
    WHEN NOT (coalesce(v_exp.ai_parsed, false) AND v_exp.status IS NOT NULL
              AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = p_expense_id)) THEN 'not_itemised'
    WHEN EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_exp.trip_id AND t.archived_at IS NOT NULL) THEN 'archived'
    WHEN coalesce(v_frozen, false) THEN 'frozen'
    WHEN v_exp.claims_closed_at IS NOT NULL THEN 'claims_closed'
    WHEN v_exp.claims_sent_at IS NULL THEN 'not_open'
    WHEN v_exp.claim_deadline IS NOT NULL AND v_exp.claim_deadline <= now() THEN 'deadline_passed'
    ELSE NULL END;

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.ln, x.id), '[]'::jsonb) INTO v_mine
  FROM (
    SELECT li.line_number AS ln, li.id,
           jsonb_build_object(
             'line_item_id', li.id, 'line_number', li.line_number, 'name', li.name_original, 'name_english', li.name_english,
             'quantity', li.quantity, 'total', li.total_amount, 'shared_by_all', li.shared_by_all,
             'my_quantity', cl.quantity_claimed - cl.leftover_quantity, 'my_amount', cl.amount_owed - cl.leftover_amount,
             'leftover_amount', cl.leftover_amount,
             'others', CASE WHEN li.shared_by_all THEN '[]'::jsonb ELSE
                         (SELECT coalesce(jsonb_agg(public._receipt_token_name(o.user_id) ORDER BY o.user_id), '[]'::jsonb)
                          FROM public.expense_item_claims o
                          WHERE o.line_item_id = li.id AND o.user_id <> p_uid AND o.quantity_claimed - o.leftover_quantity > 0) END,
             'can_toggle', public._receipt_can_toggle(li.id, p_uid)) AS j
    FROM public.expense_line_items li
    JOIN public.expense_item_claims cl ON cl.line_item_id = li.id AND cl.user_id = p_uid
    WHERE li.expense_id = p_expense_id AND (cl.quantity_claimed - cl.leftover_quantity > 0 OR cl.leftover_amount > 0)
  ) x;

  SELECT coalesce(jsonb_agg(x.j ORDER BY x.ln, x.id), '[]'::jsonb) INTO v_avail
  FROM (
    SELECT li.line_number AS ln, li.id,
           jsonb_build_object(
             'line_item_id', li.id, 'line_number', li.line_number, 'name', li.name_original, 'name_english', li.name_english,
             'quantity', li.quantity, 'total', li.total_amount,
             'others', (SELECT coalesce(jsonb_agg(public._receipt_token_name(o.user_id) ORDER BY o.user_id), '[]'::jsonb)
                        FROM public.expense_item_claims o
                        WHERE o.line_item_id = li.id AND o.user_id <> p_uid AND o.quantity_claimed - o.leftover_quantity > 0)) AS j
    FROM public.expense_line_items li
    WHERE li.expense_id = p_expense_id AND li.total_amount > 0 AND NOT li.shared_by_all
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims m
                      WHERE m.line_item_id = li.id AND m.user_id = p_uid AND m.quantity_claimed - m.leftover_quantity > 0)
      AND public._receipt_can_toggle(li.id, p_uid)
  ) x;

  SELECT coalesce(sum(cl.amount_owed), 0), coalesce(sum(cl.leftover_amount), 0) INTO v_my_total, v_my_left
  FROM public.expense_item_claims cl WHERE cl.expense_id = p_expense_id AND cl.user_id = p_uid;
  SELECT coalesce(sum(l.remaining_minor), 0) INTO v_unclaimed_minor FROM public._receipt_lines(p_expense_id, true) l;

  RETURN jsonb_build_object(
    'result', 'ok',
    'expense', jsonb_build_object(
      'id', v_exp.id, 'title', v_exp.description, 'currency', v_exp.currency, 'amount', v_exp.amount,
      'payer_id', v_exp.paid_by, 'payer_first_name', public._receipt_token_name(v_exp.paid_by),
      'trip_id', v_exp.trip_id, 'trip_name', v_trip_name),
    'me', jsonb_build_object('user_id', p_uid, 'first_name', public._receipt_token_name(p_uid), 'is_payer', v_exp.paid_by = p_uid),
    'on_receipt', p_uid = ANY (v_tagged),
    'response', v_resp,
    'deadline', v_exp.claim_deadline,
    'sent_at', v_exp.claims_sent_at,
    'closed_at', v_exp.claims_closed_at,
    'frozen', coalesce(v_frozen, false),
    'editable', v_reason IS NULL,
    'closed_reason', v_reason,
    'my_items', v_mine,
    'available_items', v_avail,
    'my_total', round(v_my_total, v_digits),
    'my_leftover_total', round(v_my_left, v_digits),
    'unclaimed_total', round(v_unclaimed_minor::numeric / v_pw, v_digits),
    'notices_enabled', coalesce(v_notices, true));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Leaving
-- ---------------------------------------------------------------------------------------------------------------------
-- Everything standing between one person and leaving one trip, as a list; empty = they may go. Internal.
CREATE OR REPLACE FUNCTION public._leave_blockers(p_trip_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role text;
  v_out jsonb := '[]'::jsonb;
  v_pay jsonb;
  v_net numeric;
  v_unconv integer;
  v_base text;
BEGIN
  SELECT tp.role::text INTO v_role FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active;
  IF NOT FOUND THEN
    RETURN jsonb_build_array(jsonb_build_object('code', 'not_member'));
  END IF;
  IF v_role = 'organizer' AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = p_trip_id AND o.user_id <> p_user_id AND o.active AND o.role::text = 'organizer') THEN
    v_out := v_out || jsonb_build_object('code', 'last_organiser');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', 'open_payment', 'direction', CASE WHEN s.from_user_id = p_user_id THEN 'pay' ELSE 'receive' END,
             'other_name', coalesce(nullif(btrim(u.first_name), ''), nullif(btrim(u.full_name), ''), 'someone'), 'amount', s.amount, 'currency', s.currency, 'status', s.status) ORDER BY s.id), '[]'::jsonb)
    INTO v_pay
  FROM public.settlements s
  LEFT JOIN public.users u ON u.id = CASE WHEN s.from_user_id = p_user_id THEN s.to_user_id ELSE s.from_user_id END
  WHERE s.trip_id = p_trip_id AND (s.from_user_id = p_user_id OR s.to_user_id = p_user_id) AND coalesce(s.status, 'confirmed') <> 'confirmed';
  v_out := v_out || v_pay;
  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv FROM public.trip_participant_balance_minor(p_trip_id, p_user_id) b;
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF coalesce(v_unconv, 0) > 0 THEN
    v_out := v_out || jsonb_build_object('code', 'missing_rates', 'count', v_unconv);
  ELSIF abs(coalesce(v_net, 0)) > 1 THEN
    v_out := v_out || jsonb_build_object('code', 'balance', 'net_minor', v_net, 'currency', v_base);
  END IF;
  RETURN v_out;
END
$$;

CREATE OR REPLACE FUNCTION public.trip_leave_check(p_trip_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_b jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  v_b := public._leave_blockers(p_trip_id, v_uid);
  RETURN jsonb_build_object('can_leave', v_b = '[]'::jsonb, 'blockers', v_b);
END
$$;

-- Take one person off one trip, if nothing stands in the way. Returns the blockers (empty = they have left). Internal.
CREATE OR REPLACE FUNCTION public._do_leave(p_trip_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_b jsonb;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
BEGIN
  -- their own row first, then the trip (the order the capacity rule and the waitlist offer use); their payments are held still so a confirmation cannot slip in between
  PERFORM 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.trips t WHERE t.id = p_trip_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.settlements s WHERE s.trip_id = p_trip_id AND (s.from_user_id = p_user_id OR s.to_user_id = p_user_id) FOR UPDATE;
  v_b := public._leave_blockers(p_trip_id, p_user_id);
  IF v_b <> '[]'::jsonb THEN
    RETURN v_b;
  END IF;
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, p_user_id, 'participant_left', jsonb_build_object('type', 'participant', 'id', p_user_id, 'label', 'participant'), jsonb_build_object('user_id', p_user_id));
  PERFORM set_config('app.trip_lifecycle', '1', true);
  UPDATE public.trip_participants SET active = false, role = 'participant', left_at = now(), hidden_at = NULL WHERE trip_id = p_trip_id AND user_id = p_user_id;
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN v_b;
END
$$;

CREATE OR REPLACE FUNCTION public.leave_trip(p_trip_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_b jsonb;
  v_first jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  -- a second tap after it worked is not an error
  IF EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = v_uid AND NOT tp.active AND tp.left_at IS NOT NULL) THEN
    RETURN jsonb_build_object('left', true);
  END IF;
  v_b := public._do_leave(p_trip_id, v_uid);
  IF v_b = '[]'::jsonb THEN
    RETURN jsonb_build_object('left', true);
  END IF;
  v_first := v_b -> 0;
  RAISE EXCEPTION '%', CASE v_first ->> 'code'
      WHEN 'not_member' THEN 'You are not on this trip.'
      WHEN 'last_organiser' THEN 'You''re the only organiser. Make someone else an organiser first.'
      WHEN 'open_payment' THEN 'A payment involving you is still in progress. Finish it first.'
      WHEN 'missing_rates' THEN 'Some expenses you are part of have no exchange rate yet, so your balance is not known.'
      ELSE 'You still have an open balance. Settle up first.'
    END USING ERRCODE = 'P0001', HINT = 'cannot_leave';
END
$$;

-- "Leave every trip that allows it" (account deletion, T4). The signed-in person for themself; the service role may name the person.
-- Returns { "left": [trip ids], "blocked": [ { trip_id, name, blockers } ] }.
CREATE OR REPLACE FUNCTION public.leave_all_trips(p_user_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  r record;
  v_b jsonb;
  v_left jsonb := '[]'::jsonb;
  v_blocked jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL AND auth.role() = 'service_role' THEN
    v_uid := p_user_id;
  ELSIF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'You can only do this for yourself.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  FOR r IN SELECT tp.trip_id, t.name FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id WHERE tp.user_id = v_uid AND tp.active ORDER BY tp.trip_id LOOP
    v_b := public._do_leave(r.trip_id, v_uid);
    IF v_b = '[]'::jsonb THEN
      v_left := v_left || to_jsonb(r.trip_id);
    ELSE
      v_blocked := v_blocked || jsonb_build_object('trip_id', r.trip_id, 'name', r.name, 'blockers', v_b);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('left', v_left, 'blocked', v_blocked);
END
$$;

-- Two live functions gain one line each, so that leaving (and coming back through a link) is allowed to change one's own row. Bodies otherwise as before.
CREATE OR REPLACE FUNCTION public.guard_participant_role_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF coalesce(current_setting('app.trip_lifecycle', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT (
      public.is_trip_organizer(NEW.trip_id, auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.users
        WHERE id = auth.uid() AND role = 'admin'::public.user_role
      )
    ) THEN
      RAISE EXCEPTION 'Only trip organizers may change participant roles';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public.guard_participant_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce(current_setting('app.trip_lifecycle', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF public.is_admin(v_uid) OR public.is_trip_organizer(OLD.trip_id, v_uid) THEN
    RETURN NEW;
  END IF;
  IF OLD.active IS NOT TRUE AND NEW.active IS TRUE THEN
    RAISE EXCEPTION 'Only an organiser can add someone back to a trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.waitlist_offer_expires_at IS NOT NULL AND NEW.waitlist_offer_expires_at IS DISTINCT FROM OLD.waitlist_offer_expires_at THEN
    RAISE EXCEPTION 'Only an organiser can offer a waitlist place' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Only trip organizers may change participant roles' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;

-- join_trip_via_link: the body of 20261222140000, except that somebody who LEFT (not removed) may come back.
CREATE OR REPLACE FUNCTION public.join_trip_via_link(p_code text, p_user_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid;
  v_inv public.invitations%ROWTYPE;
  v_part public.trip_participants%ROWTYPE;
  v_returning boolean := false;
  v_code text := upper(btrim(coalesce(p_code, '')));
BEGIN
  IF auth.role() = 'service_role' AND auth.uid() IS NULL THEN
    v_uid := p_user_id;
  ELSE
    v_uid := auth.uid();
    IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'You can only join a trip as yourself' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid) THEN
    RAISE EXCEPTION 'That account does not exist' USING ERRCODE = '22023', HINT = 'no_account';
  END IF;
  IF v_code = '' OR public.invitation_code_locked_out(v_code) THEN
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;

  SELECT * INTO v_inv FROM public.invitations i WHERE i.code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(v_code, false, 'join_trip_via_link');
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;
  -- a single-use code (with or without a trip) is for redeem_invitation: the app tries this function first, then that one
  IF NOT v_inv.multi_use THEN
    RAISE EXCEPTION 'This is a personal invitation code, not a trip link' USING ERRCODE = '22023', HINT = 'not_a_link';
  END IF;
  IF v_inv.trip_id IS NULL THEN
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;

  -- someone already on the trip is simply sent to it: no use is counted, nothing is changed
  SELECT * INTO v_part FROM public.trip_participants tp WHERE tp.trip_id = v_inv.trip_id AND tp.user_id = v_uid;
  IF FOUND AND v_part.active THEN
    RETURN jsonb_build_object('trip_id', v_inv.trip_id, 'joined', false, 'already_member', true);
  END IF;
  IF FOUND AND NOT v_part.active THEN
    IF v_part.left_at IS NULL THEN
      RAISE EXCEPTION 'An organiser took you off this trip. Ask them to add you back.' USING ERRCODE = '42501', HINT = 'removed';
    END IF;
    v_returning := true;
  END IF;

  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invite link has been switched off. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'revoked';
  END IF;
  IF v_inv.max_uses IS NOT NULL AND v_inv.current_uses >= v_inv.max_uses THEN
    RAISE EXCEPTION 'This invite link has been used by as many people as it allows. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'used_up';
  END IF;
  IF v_inv.expires_at IS NOT NULL AND v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite link has run out. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'expired';
  END IF;
  IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_inv.trip_id AND t.archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This trip is archived, so nobody can join it just now.' USING ERRCODE = 'P0001', HINT = 'archived';
  END IF;

  IF v_returning THEN
    PERFORM set_config('app.trip_lifecycle', '1', true);
    UPDATE public.trip_participants SET active = true, role = 'participant' WHERE trip_id = v_inv.trip_id AND user_id = v_uid;
    PERFORM set_config('app.trip_lifecycle', '', true);
  ELSE
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_inv.trip_id, v_uid, 'participant') ON CONFLICT (trip_id, user_id) DO NOTHING;
  END IF;
  INSERT INTO public.invitation_redemptions (invitation_id, user_id, trip_id) VALUES (v_inv.id, v_uid, v_inv.trip_id) ON CONFLICT DO NOTHING;

  PERFORM set_config('app.invite_link_redeem', '1', true);
  UPDATE public.invitations
  SET current_uses = current_uses + 1,
      expires_at = CASE WHEN max_uses IS NOT NULL AND current_uses + 1 >= max_uses THEN least(coalesce(expires_at, now()), now() - interval '1 second') ELSE expires_at END
  WHERE id = v_inv.id;
  PERFORM set_config('app.invite_link_redeem', '', true);

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_inv.trip_id, v_uid, 'participant_joined', jsonb_build_object('type', 'participant', 'id', v_uid, 'label', 'participant'), jsonb_build_object('user_id', v_uid, 'via', 'link'));

  RETURN jsonb_build_object('trip_id', v_inv.trip_id, 'joined', true, 'already_member', false);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Deleting a trip
-- ---------------------------------------------------------------------------------------------------------------------
-- The one rule. reason: null (may delete) | 'not_allowed' | 'carried_balance' | 'has_money'. Internal.
CREATE OR REPLACE FUNCTION public._trip_delete_rule(p_trip_id uuid, p_uid uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_trip record;
  v_admin boolean := coalesce(public.is_admin(p_uid), false);
  v_expenses integer;
  v_payments integer;
  v_carried integer := 0;
  v_carried_out integer := 0;
  v_people integer;
  v_others boolean;
  v_all_test boolean;
  v_reason text;
BEGIN
  SELECT t.id, t.name, t.created_by INTO v_trip FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT FOUND OR p_uid IS NULL OR NOT (v_admin OR (v_trip.created_by = p_uid AND coalesce(public.is_trip_organizer(p_trip_id, p_uid), false))) THEN
    RETURN jsonb_build_object('can_delete', false, 'reason', 'not_allowed', 'override_available', false);
  END IF;
  SELECT count(*) INTO v_expenses FROM public.expenses e WHERE e.trip_id = p_trip_id;
  SELECT count(*) INTO v_payments FROM public.settlements s WHERE s.trip_id = p_trip_id;
  IF to_regclass('public.settlement_carryovers') IS NOT NULL THEN
    EXECUTE 'SELECT count(*), count(*) FILTER (WHERE source_trip_id = $1 AND trip_id <> $1) FROM public.settlement_carryovers WHERE trip_id = $1 OR source_trip_id = $1'
      INTO v_carried, v_carried_out USING p_trip_id;
  END IF;
  SELECT count(*) INTO v_people FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.active;
  -- "another participant" = anybody but the creator, ever (removed people keep their row)
  v_others := EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id IS DISTINCT FROM v_trip.created_by);
  -- test-only: every person ever on it (and its creator) is a test account or the admin asking
  v_all_test := v_admin AND NOT EXISTS (
    SELECT 1 FROM (SELECT tp.user_id AS uid FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id UNION SELECT v_trip.created_by) p
    LEFT JOIN public.users u ON u.id = p.uid
    WHERE p.uid IS NOT NULL AND p.uid <> p_uid AND coalesce(u.is_test, false) IS NOT TRUE);
  v_reason := CASE
    WHEN v_carried_out > 0 THEN 'carried_balance'
    WHEN (v_expenses + v_payments + v_carried) > 0 AND v_others THEN 'has_money'
  END;
  RETURN jsonb_build_object('can_delete', v_reason IS NULL, 'reason', v_reason, 'override_available', coalesce(v_reason = 'has_money' AND v_all_test, false), 'name', v_trip.name,
    'counts', jsonb_build_object('people', v_people, 'expenses', v_expenses, 'payments', v_payments));
END
$$;

CREATE OR REPLACE FUNCTION public.trip_delete_check(p_trip_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  RETURN public._trip_delete_rule(p_trip_id, auth.uid());
END
$$;

CREATE OR REPLACE FUNCTION public.delete_trip(p_trip_id uuid, p_confirm_name text, p_test_override boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rule jsonb;
  v_name text;
  v_files integer := 0;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  -- FOR UPDATE: nobody can add an expense, a payment or a person while this decides (their foreign key needs the trip row)
  SELECT t.name INTO v_name FROM public.trips t WHERE t.id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  v_rule := public._trip_delete_rule(p_trip_id, v_uid);
  IF v_rule ->> 'reason' = 'not_allowed' THEN
    RAISE EXCEPTION 'Only the person who made this trip, while they organise it, or a site admin can delete it.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF NOT (v_rule ->> 'can_delete')::boolean AND NOT (coalesce(p_test_override, false) AND (v_rule ->> 'override_available')::boolean) THEN
    RAISE EXCEPTION '%', CASE v_rule ->> 'reason'
        WHEN 'carried_balance' THEN 'A balance from this trip has been carried into another trip. Archive it instead.'
        ELSE 'This trip has money recorded on it and other people have been on it. Archive it instead.'
      END USING ERRCODE = 'P0001', HINT = 'archive_instead';
  END IF;
  IF lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(coalesce(v_name, ''))) THEN
    RAISE EXCEPTION 'That is not the trip''s name.' USING ERRCODE = 'P0001', HINT = 'wrong_name';
  END IF;

  -- receipt files used by this trip (now or before an edit) and by no other trip (neither its expenses nor its bookings)
  INSERT INTO public.storage_cleanup_queue (bucket, path, reason, source_trip)
  SELECT 'receipts', f.path, 'trip_deleted', p_trip_id
  FROM (
    SELECT e.receipt_url AS path FROM public.expenses e WHERE e.trip_id = p_trip_id
    UNION SELECT h.before ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
    UNION SELECT h.after ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
  ) f
  WHERE f.path IS NOT NULL AND btrim(f.path) <> '' AND f.path !~* '^https?:'
    AND NOT EXISTS (SELECT 1 FROM public.expenses o WHERE o.receipt_url = f.path AND o.trip_id <> p_trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = f.path AND b.trip_id <> p_trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.expense_history oh WHERE oh.trip_id <> p_trip_id AND (oh.before ->> 'receipt_url' = f.path OR oh.after ->> 'receipt_url' = f.path))
  ON CONFLICT (bucket, path) DO UPDATE SET done_at = NULL, attempts = 0;
  GET DIAGNOSTICS v_files = ROW_COUNT;

  PERFORM set_config('app.trip_lifecycle', '1', true);
  DELETE FROM public.trips WHERE id = p_trip_id;   -- the foreign keys take the rest with it
  -- any table with a trip_id but no foreign key to trips (history, redemptions, whatever comes later) is cleared too
  FOR r IN
    SELECT c.relname FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'trip_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.atttypid = 'uuid'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'public.trips'::regclass)
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE trip_id = $1', r.relname) USING p_trip_id;
  END LOOP;
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN jsonb_build_object('deleted', true, 'files_to_remove', v_files);
END
$$;

-- The app may no longer delete a trip row directly: the rules above would be worth nothing.
DROP POLICY IF EXISTS "Trip creators can delete their trips" ON public.trips;
REVOKE DELETE ON public.trips FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_user_test_flag(p_user_id uuid, p_is_test boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.is_admin(auth.uid()), false) THEN
    RAISE EXCEPTION 'Only a site admin can do this.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  UPDATE public.users SET is_test = coalesce(p_is_test, false) WHERE id = p_user_id;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. my_dashboard(): the body of 20261222130000 plus "hidden", without trips I left; an archived trip only counts payments waiting for me to confirm, a hidden one counts nothing
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH me AS (
    SELECT auth.uid() AS uid
  ),
  vis AS (
    SELECT t.id, (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date AS today
    FROM public.trips t
  ),
  cnt AS (
    SELECT tp.trip_id,
           count(*)::int AS participant_count,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'confirmed'))::int AS going,
           (count(*) FILTER (WHERE tp.confirmation_status::text = 'pending'))::int AS invited
    FROM public.trip_participants tp
    JOIN vis ON vis.id = tp.trip_id
    WHERE tp.active
    GROUP BY tp.trip_id
  ),
  mine AS (
    SELECT tp.trip_id, tp.role::text AS role, tp.confirmation_status::text AS cs, tp.hidden_at
    FROM public.trip_participants tp
    JOIN me ON tp.user_id = me.uid
    WHERE tp.active
  ),
  a_rsvp AS (
    SELECT t.id AS trip_id, 1 AS n
    FROM public.trips t
    JOIN mine m ON m.trip_id = t.id
    WHERE t.archived_at IS NULL
      AND t.confirmation_enabled IS TRUE
      AND (m.cs = 'pending' OR (m.cs = 'interested' AND t.confirmation_deadline IS NOT NULL))
      AND t.status::text NOT IN ('booked_awaiting_departure', 'trip_ongoing', 'trip_completed')
  ),
  b_questions AS (
    SELECT s.trip_id, count(*)::int AS n
    FROM public.planning_sections s
    JOIN public.trips t ON t.id = s.trip_id
    JOIN mine m ON m.trip_id = s.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND coalesce(s.metadata ->> 'ideas_bucket', '') <> 'true'
      AND s.status::text <> 'completed'
      AND t.status::text <> 'trip_completed'
      AND coalesce(m.cs, '') NOT IN ('declined', 'cancelled')
      AND (s.vote_deadline IS NULL OR s.vote_deadline > now())
      AND EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text <> 'cancelled')
      AND (coalesce(s.metadata ->> 'decision_shape', 'vote') = 'personal'
           OR NOT EXISTS (SELECT 1 FROM public.options o WHERE o.section_id = s.id AND o.status::text = 'booked'))
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.selections x ON x.option_id = o.id WHERE o.section_id = s.id AND x.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.options o JOIN public.option_votes v ON v.option_id = o.id WHERE o.section_id = s.id AND v.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.question_passes qp WHERE qp.section_id = s.id AND qp.user_id = me.uid)
    GROUP BY s.trip_id
  ),
  c_payments AS (
    SELECT st.trip_id, count(*)::int AS n
    FROM public.settlements st
    JOIN public.trips t ON t.id = st.trip_id AND t.settlement_snapshot IS NOT NULL
    JOIN mine m ON m.trip_id = st.trip_id
    CROSS JOIN me
    WHERE (st.from_user_id = me.uid AND st.status = 'suggested' AND t.archived_at IS NULL)
       OR (st.to_user_id = me.uid AND st.status = 'marked_paid')
    GROUP BY st.trip_id
  ),
  d_receipts AS (
    SELECT e.trip_id, count(*)::int AS n
    FROM public.expenses e
    JOIN mine m ON m.trip_id = e.trip_id
    JOIN public.trips t ON t.id = e.trip_id AND t.archived_at IS NULL
    CROSS JOIN me
    WHERE e.ai_parsed IS TRUE
      AND e.status IS NOT NULL
      AND e.status::text <> 'allocated'
      AND e.claims_sent_at IS NOT NULL
      AND e.claims_closed_at IS NULL
      AND (e.claim_deadline IS NULL OR e.claim_deadline > now())
      AND e.paid_by <> me.uid
      AND (e.participant_ids IS NULL OR cardinality(e.participant_ids) = 0 OR me.uid = ANY (e.participant_ids))
      AND NOT EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = e.id AND c.user_id = me.uid)
      AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r WHERE r.expense_id = e.id AND r.user_id = me.uid)
    GROUP BY e.trip_id
  ),
  e_todos AS (
    SELECT a.trip_id, count(*)::int AS n
    FROM public.trip_actions a
    JOIN public.trips t ON t.id = a.trip_id
    JOIN vis ON vis.id = a.trip_id
    JOIN mine m ON m.trip_id = a.trip_id
    CROSS JOIN me
    WHERE t.archived_at IS NULL
      AND a.assigned_to = me.uid
      AND a.completed_at IS NULL
      AND CASE WHEN a.deadline_kind = 'before_trip' THEN t.start_date < vis.today ELSE a.due_date < vis.today END
    GROUP BY a.trip_id
  ),
  attn AS (
    SELECT trip_id, sum(n)::int AS n
    FROM (
      SELECT trip_id, n FROM a_rsvp
      UNION ALL SELECT trip_id, n FROM b_questions
      UNION ALL SELECT trip_id, n FROM c_payments
      UNION ALL SELECT trip_id, n FROM d_receipts
      UNION ALL SELECT trip_id, n FROM e_todos
    ) u
    GROUP BY trip_id
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'trip', to_jsonb(t),
        'is_member', (m.trip_id IS NOT NULL),
        'my_role', m.role,
        'hidden', (m.hidden_at IS NOT NULL),
        'going', coalesce(c.going, 0),
        'invited', coalesce(c.invited, 0),
        'participant_count', coalesce(c.participant_count, 0),
        'capacity', t.capacity_limit,
        'attention', CASE WHEN m.trip_id IS NULL OR m.hidden_at IS NOT NULL THEN 0 ELSE coalesce(attn.n, 0) END
      )
      ORDER BY t.start_date DESC, t.id
    ),
    '[]'::jsonb
  )
  FROM public.trips t
  LEFT JOIN cnt c ON c.trip_id = t.id
  LEFT JOIN mine m ON m.trip_id = t.id
  LEFT JOIN attn ON attn.trip_id = t.id
  -- a trip I left is gone from my list even when I made it (the creator can still open the row); a site admin keeps seeing every trip
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants x, me WHERE x.trip_id = t.id AND x.user_id = me.uid AND NOT x.active AND x.left_at IS NOT NULL AND NOT coalesce(public.is_admin(me.uid), false))
$$;

-- The names and dates of trips I am no longer on (left or removed), for "Download my data": row security hides those trips, so the file could only say "a trip". Nothing else about them.
CREATE OR REPLACE FUNCTION public.my_past_trips()
RETURNS TABLE (trip_id uuid, name text, start_date date, end_date date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.name, t.start_date, t.end_date
  FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id
  WHERE tp.user_id = auth.uid() AND tp.active IS NOT TRUE
  ORDER BY t.start_date, t.id
$$;
REVOKE ALL ON FUNCTION public.my_past_trips() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_past_trips() TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.guard_user_test_flag(), public.guard_participant_lifecycle_columns(), public.release_todos_of_former_member(), public.guard_archived_trip(),
  public.guard_conditional_date(), public.guard_removal_of_leaver(), public.guard_participant_role_change(), public.guard_participant_self_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._leave_blockers(uuid, uuid), public._do_leave(uuid, uuid), public._trip_delete_rule(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_trip_archived(uuid, boolean), public.set_trip_hidden(uuid, boolean), public.trip_leave_check(uuid), public.leave_trip(uuid), public.leave_all_trips(uuid),
  public.trip_delete_check(uuid), public.delete_trip(uuid, text, boolean), public.set_user_test_flag(uuid, boolean), public.join_trip_via_link(text, uuid), public.my_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_trip_archived(uuid, boolean), public.set_trip_hidden(uuid, boolean), public.trip_leave_check(uuid), public.leave_trip(uuid), public.leave_all_trips(uuid),
  public.trip_delete_check(uuid), public.delete_trip(uuid, text, boolean), public.set_user_test_flag(uuid, boolean), public.join_trip_via_link(text, uuid), public.my_dashboard() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
