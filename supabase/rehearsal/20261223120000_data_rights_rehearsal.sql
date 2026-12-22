-- DATA RIGHTS REHEARSAL (generated from supabase/rehearsal/rehearsal_data_rights.template.sql + the migration by scripts/build-rehearsal-data-rights.mjs; do not edit by hand).
-- ONE batch that applies 20261223120000_data_rights.sql, then deletes temporary accounts and ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". The people are created inside the transaction (auth.users -> handle_new_user). Only the test trip 17c173d4-... is touched.
-- No email is sent and no name or id is printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223120000_data_rights.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Data rights (package T4): delete an account without changing anybody else's money, and two profile settings.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. THE ACCOUNT TOMBSTONE. Until now public.users was deleted together with the sign-in account (users_id_fkey ... ON DELETE CASCADE), and that row takes expenses
--      (expenses.paid_by CASCADE), shares and whole trips (trips.created_by CASCADE) with it. That foreign key is DROPPED. In its place a trigger on auth.users:
--        * an anonymised account (users.deleted_at set) keeps its row, so every expense, share and payment stays exactly as it was, attributed to "Former member";
--        * an account that was never anonymised is removed as before (the old cascade), EXCEPT that it is now refused while it has money history or created a trip
--          others are on: deleting it from the dashboard can no longer silently destroy other people's records.
--   2. delete_account(person, actor) (service role only; the delete-account edge function calls it). One transaction, idempotent, re-checks everything:
--      name, email, picture, payment details and settings are wiped from the row; private things are deleted (assistant chats and proposals, drafts, notification
--      history and preferences, tokens); votes and answers on OPEN questions are removed; to-dos are released; invite links they made are switched off; their own
--      solo travel entries are removed; names are scrubbed from the few stored copies (frozen balance snapshot, payment activity lines).
--      Refused (nothing changes) when: they are a site admin; they are the last active organiser of an unfinished trip other people are on; they owe or are owed money
--      on any trip (rounding within one minor unit ignored; a frozen trip uses the same tolerance as removing a person); an expense involving them has no exchange
--      rate; or a receipt split is waiting for their answer.
--      For an account flagged users.is_test whose trips hold only test accounts and site admins, a site admin may delete it without the organiser / money / receipt
--      checks.
--   3. account_deletion_check() for the signed-in person: the same reasons, before they press anything.
--   4. users.time_zone_manual: a time zone chosen in Profile is no longer overwritten by the device's zone at the next start.
--   5. A renamed person is renamed in trips.settlement_snapshot too.
--
-- BACKWARD COMPATIBLE with the second-release front end and functions: new columns have defaults, set_my_time_zone keeps its signature, list_addable_people keeps
--   its shape (it now leaves out deleted accounts).
-- DEPENDS ON: 20261221090000 (membership helpers), 20261221130000 (trip_participant_balance_minor), 20261222140000 (people), 20261222150000 (reminders_muted)
--   and 20261223110000 (archive / leave): users.is_test (its one definition, guard and setter set_user_test_flag) and _do_leave(), which takes the person off
--   their unfinished trips. Roll this file back BEFORE rolling that one back.
-- ROLLBACK: supabase/rehearsal/20261223120000_data_rights_rollback.sql
-- RE-RUNNABLE.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO v_missing
    FROM unnest(ARRAY['users', 'trips', 'trip_participants', 'expenses', 'expense_splits', 'settlements', 'activity_feed', 'invitations', 'notifications']) AS t
   WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'data rights migration: these tables are missing, so this is not the expected database: %', v_missing;
  END IF;
  IF to_regclass('auth.users') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: auth.users is missing';
  END IF;
  IF to_regprocedure('public.trip_participant_balance_minor(uuid,uuid)') IS NULL OR to_regprocedure('public.list_addable_people(uuid)') IS NULL
     OR to_regprocedure('public.set_my_time_zone(text)') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: the earlier releases (ledger, people, time zones) are not applied';
  END IF;
  IF to_regprocedure('public._do_leave(uuid,uuid)') IS NULL OR to_regprocedure('public.set_user_test_flag(uuid,boolean)') IS NULL THEN
    RAISE EXCEPTION 'data rights migration: apply 20261223110000_trip_lifecycle.sql first';
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns, the audit table
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS time_zone_manual boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.users.deleted_at IS 'Set when the account was deleted. The row stays as "Former member" so other people''s money history is unchanged.';
COMMENT ON COLUMN public.users.time_zone_manual IS 'The person picked users.time_zone themselves; the device zone does not overwrite it.';

-- No personal data: ids of rows that are already anonymous, who asked, and when.
CREATE TABLE IF NOT EXISTS public.account_deletions (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL,
  requested_by text        NOT NULL CHECK (requested_by IN ('self', 'admin')),
  actor        uuid,
  at           timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.account_deletions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.account_deletions TO authenticated;
GRANT ALL ON TABLE public.account_deletions TO service_role;
DROP POLICY IF EXISTS account_deletions_admin_read ON public.account_deletions;
CREATE POLICY account_deletions_admin_read ON public.account_deletions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role::text = 'admin'));

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Guards
-- ---------------------------------------------------------------------------------------------------------------------
-- A signed-in person cannot set deleted_at (users.is_test has its own guard from the archive / leave migration), and a deleted account's old session cannot edit it. NOT security definer: current_user tells a direct
-- write (authenticated) from one made inside a definer function.
CREATE OR REPLACE FUNCTION public.guard_account_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'That cannot be set here.' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'That cannot be set here.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_account_columns ON public.users;
CREATE TRIGGER guard_account_columns BEFORE INSERT OR UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_account_columns();

-- A deleted account cannot be added to (or brought back to) a trip, by any path.
CREATE OR REPLACE FUNCTION public.guard_deleted_participant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.active IS TRUE AND (TG_OP = 'INSERT' OR OLD.active IS NOT TRUE)
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = NEW.user_id AND u.deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This account has been deleted, so it cannot be added to a trip.' USING ERRCODE = '23514', HINT = 'account_deleted';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_deleted_participant ON public.trip_participants;
CREATE TRIGGER guard_deleted_participant BEFORE INSERT OR UPDATE OF active ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_participant();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. A new name reaches the stored copy in a frozen trip's balance snapshot (shown for older snapshots)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_snapshot_names()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := coalesce(nullif(btrim(NEW.full_name), ''), nullif(btrim(NEW.first_name), ''), 'Former member');
  v_id text := NEW.id::text;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
BEGIN
  IF NEW.full_name IS NOT DISTINCT FROM OLD.full_name AND NEW.first_name IS NOT DISTINCT FROM OLD.first_name THEN
    RETURN NEW;
  END IF;
  -- a name is not the trip's content: an archived trip's stored names may follow it (the archive guard would otherwise refuse the person's own rename)
  PERFORM set_config('app.trip_lifecycle', '1', true);
  UPDATE public.trips t SET settlement_snapshot = t.settlement_snapshot
    || CASE WHEN jsonb_typeof(t.settlement_snapshot -> 'transactions') = 'array' THEN jsonb_build_object('transactions',
         (SELECT coalesce(jsonb_agg(x.e
                   || CASE WHEN x.e ->> 'from' = v_id THEN jsonb_build_object('fromName', v_name) ELSE '{}'::jsonb END
                   || CASE WHEN x.e ->> 'to' = v_id THEN jsonb_build_object('toName', v_name) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
            FROM jsonb_array_elements(t.settlement_snapshot -> 'transactions') WITH ORDINALITY AS x(e, n))) ELSE '{}'::jsonb END
    || CASE WHEN jsonb_typeof(t.settlement_snapshot -> 'balances') = 'array' THEN jsonb_build_object('balances',
         (SELECT coalesce(jsonb_agg(x.e || CASE WHEN x.e ->> 'userId' = v_id THEN jsonb_build_object('name', v_name) ELSE '{}'::jsonb END ORDER BY x.n), '[]'::jsonb)
            FROM jsonb_array_elements(t.settlement_snapshot -> 'balances') WITH ORDINALITY AS x(e, n))) ELSE '{}'::jsonb END
   WHERE jsonb_typeof(t.settlement_snapshot) = 'object' AND position(v_id IN t.settlement_snapshot::text) > 0;
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS sync_snapshot_names ON public.users;
CREATE TRIGGER sync_snapshot_names AFTER UPDATE OF full_name, first_name ON public.users FOR EACH ROW EXECUTE FUNCTION public.sync_snapshot_names();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The sign-in account and the profile row are no longer tied by a cascade
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_auth_user_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.id = OLD.id AND u.deleted_at IS NOT NULL) THEN
    RETURN OLD;   -- anonymised: the "Former member" row stays
  END IF;
  IF EXISTS (SELECT 1 FROM public.expenses e WHERE e.paid_by = OLD.id)
     OR EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.from_user_id = OLD.id OR s.to_user_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.trips t JOIN public.trip_participants p ON p.trip_id = t.id WHERE t.created_by = OLD.id AND p.user_id <> OLD.id) THEN
    RAISE EXCEPTION 'This account has money records or trips other people rely on. Use "Delete my account" or "Remove a test account" in the app; deleting it here would erase them.'
      USING ERRCODE = '23503';
  END IF;
  DELETE FROM public.users u WHERE u.id = OLD.id;   -- what the foreign key used to do
  RETURN OLD;
END
$$;
DROP TRIGGER IF EXISTS on_auth_user_deleted ON auth.users;
CREATE TRIGGER on_auth_user_deleted BEFORE DELETE ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_auth_user_deleted();
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_id_fkey;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Why an account cannot be deleted yet
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._account_trip_ids(p_user uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT x.trip_id FROM (
    SELECT trip_id FROM public.trip_participants WHERE user_id = p_user
    UNION SELECT trip_id FROM public.expenses WHERE paid_by = p_user
    UNION SELECT e.trip_id FROM public.expense_splits s JOIN public.expenses e ON e.id = s.expense_id WHERE s.user_id = p_user
    UNION SELECT e.trip_id FROM public.expense_item_claims c JOIN public.expenses e ON e.id = c.expense_id WHERE c.user_id = p_user
    UNION SELECT trip_id FROM public.settlements WHERE from_user_id = p_user OR to_user_id = p_user
    UNION SELECT trip_id FROM public.settlement_carryovers WHERE from_user_id = p_user OR to_user_id = p_user
  ) x WHERE x.trip_id IS NOT NULL
$$;

-- A test account no real person depends on: flagged, and every trip it is on holds only test accounts and site admins (or is itself flagged as a test trip).
CREATE OR REPLACE FUNCTION public._account_is_test_only(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT u.is_test FROM public.users u WHERE u.id = p_user), false)
     AND NOT EXISTS (
       SELECT 1 FROM public._account_trip_ids(p_user) AS a(trip_id) JOIN public.trips t ON t.id = a.trip_id
        WHERE coalesce((to_jsonb(t) ->> 'is_test')::boolean, false) IS NOT TRUE
          AND EXISTS (SELECT 1 FROM public.trip_participants o JOIN public.users u ON u.id = o.user_id
                       WHERE o.trip_id = t.id AND o.user_id <> p_user AND NOT u.is_test AND u.role::text <> 'admin' AND u.deleted_at IS NULL))
$$;

CREATE OR REPLACE FUNCTION public._account_blockers(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_out jsonb := '[]'::jsonb;
  r record;
  b record;
BEGIN
  IF public.is_admin(p_user) THEN
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.role::text = 'admin' AND u.id <> p_user AND u.deleted_at IS NULL) THEN
      v_out := v_out || jsonb_build_object('kind', 'only_admin');
    ELSE
      v_out := v_out || jsonb_build_object('kind', 'admin_role');
    END IF;
  END IF;

  IF public._account_is_test_only(p_user) THEN
    RETURN v_out;
  END IF;

  FOR r IN
    SELECT t.id, t.name, t.base_currency, t.end_date, t.status::text AS status, to_jsonb(t) ->> 'archived_at' AS archived_at
      FROM public.trips t WHERE t.id IN (SELECT public._account_trip_ids(p_user)) ORDER BY t.start_date, t.id
  LOOP
    IF r.status IS DISTINCT FROM 'trip_completed' AND r.end_date >= CURRENT_DATE AND r.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = r.id AND p.user_id = p_user AND p.active AND p.role::text = 'organizer')
       AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active AND o.role::text = 'organizer')
       AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active) THEN
      v_out := v_out || jsonb_build_object('kind', 'last_organiser', 'trip_id', r.id, 'trip_name', r.name);
    END IF;

    SELECT * INTO b FROM public.trip_participant_balance_minor(r.id, p_user);
    IF coalesce(b.unconvertible_expenses, 0) > 0 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance_unknown', 'trip_id', r.id, 'trip_name', r.name);
    ELSIF abs(coalesce(b.net_minor, 0)) > 1 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance', 'trip_id', r.id, 'trip_name', r.name, 'amount_minor', b.net_minor, 'currency', coalesce(r.base_currency, 'GBP'));
    END IF;

    IF EXISTS (SELECT 1 FROM public.expenses e
                WHERE e.trip_id = r.id AND e.paid_by <> p_user AND e.claims_sent_at IS NOT NULL AND e.claims_closed_at IS NULL AND p_user = ANY (e.participant_ids)
                  AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses x WHERE x.expense_id = e.id AND x.user_id = p_user)) THEN
      v_out := v_out || jsonb_build_object('kind', 'open_receipt', 'trip_id', r.id, 'trip_name', r.name);
    END IF;
  END LOOP;
  RETURN v_out;
END
$$;

CREATE OR REPLACE FUNCTION public.account_deletion_check()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT u.deleted_at INTO v_deleted FROM public.users u WHERE u.id = v_uid;
  IF v_deleted IS NOT NULL THEN
    RETURN jsonb_build_object('deleted', true, 'blockers', '[]'::jsonb);   -- anonymised, but the sign-in account is still open: finish it
  END IF;
  RETURN jsonb_build_object('deleted', false, 'blockers', public._account_blockers(v_uid));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Delete (anonymise) an account. Service role only: the delete-account edge function has verified who is asking.
-- ---------------------------------------------------------------------------------------------------------------------
-- Receipt files this person uploaded that must stay: an expense, booking or restorable (30 days) deleted expense still points at them.
CREATE OR REPLACE FUNCTION public._account_kept_receipts(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(DISTINCT x.u), '[]'::jsonb) FROM (
    SELECT e.receipt_url AS u FROM public.expenses e WHERE position(p_user::text || '/' IN e.receipt_url) > 0
    UNION ALL SELECT b.document_url FROM public.bookings b WHERE position(p_user::text || '/' IN b.document_url) > 0
    UNION ALL SELECT h.before ->> 'receipt_url' FROM public.expense_history h
      WHERE h.action = 'delete' AND h.at > now() - interval '30 days' AND position(p_user::text || '/' IN h.before ->> 'receipt_url') > 0
  ) x
$$;

CREATE OR REPLACE FUNCTION public.delete_account(p_user uuid, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.users%ROWTYPE;
  v_blockers jsonb;
  v_trips uuid[];
  v_trip uuid;
  v_old_full text;
  v_gone constant text := 'Former member';
BEGIN
  IF p_user IS NULL OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Who to delete and who is asking are required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.users u WHERE u.id = p_user FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'blockers', jsonb_build_array(jsonb_build_object('kind', 'not_found')));
  END IF;
  IF p_actor <> p_user THEN
    IF NOT coalesce(public.is_admin(p_actor), false) THEN
      RAISE EXCEPTION 'Only the site admin can delete another account' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
    IF NOT v_row.is_test THEN
      RETURN jsonb_build_object('ok', false, 'blockers', jsonb_build_array(jsonb_build_object('kind', 'not_test_account')));
    END IF;
  END IF;
  IF v_row.deleted_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'kept_receipts', public._account_kept_receipts(p_user));
  END IF;

  SELECT coalesce(array_agg(x.id ORDER BY x.id), ARRAY[]::uuid[]) INTO v_trips FROM public._account_trip_ids(p_user) AS x(id);
  -- the lock every money write takes, then the trip rows (the last-organiser guard's lock), always in trip order
  FOREACH v_trip IN ARRAY v_trips LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));
  END LOOP;
  PERFORM 1 FROM public.trips t WHERE t.id = ANY (v_trips) ORDER BY t.id FOR NO KEY UPDATE;

  v_blockers := public._account_blockers(p_user);
  IF jsonb_array_length(v_blockers) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'blockers', v_blockers);
  END IF;

  v_old_full := nullif(btrim(v_row.full_name), '');

  -- stored copies of the name in payment activity lines
  UPDATE public.activity_feed a SET
      entity = CASE WHEN v_old_full IS NOT NULL AND a.entity ? 'label'
                    THEN jsonb_set(a.entity, '{label}', to_jsonb(replace(a.entity ->> 'label', v_old_full, v_gone))) ELSE a.entity END,
      metadata = a.metadata
        || CASE WHEN a.metadata ->> 'payer_id' = p_user::text AND a.metadata ? 'payer_name' THEN jsonb_build_object('payer_name', v_gone) ELSE '{}'::jsonb END
        || CASE WHEN a.metadata ->> 'receiver_id' = p_user::text AND a.metadata ? 'receiver_name' THEN jsonb_build_object('receiver_name', v_gone) ELSE '{}'::jsonb END
   WHERE a.trip_id = ANY (v_trips) AND a.entity ->> 'type' = 'settlement'
     AND (a.metadata ->> 'payer_id' = p_user::text OR a.metadata ->> 'receiver_id' = p_user::text
          OR EXISTS (SELECT 1 FROM public.settlements s WHERE s.id::text = a.entity ->> 'id' AND (s.from_user_id = p_user OR s.to_user_id = p_user)));

  -- answers and votes on questions that are still open stop counting; decided questions keep their history
  DELETE FROM public.option_votes v USING public.options o, public.planning_sections s
   WHERE v.user_id = p_user AND o.id = v.option_id AND s.id = o.section_id AND s.status::text <> 'completed';
  DELETE FROM public.selections v USING public.options o, public.planning_sections s
   WHERE v.user_id = p_user AND o.id = v.option_id AND s.id = o.section_id AND s.status::text <> 'completed';
  DELETE FROM public.question_passes q USING public.planning_sections s WHERE q.user_id = p_user AND s.id = q.section_id AND s.status::text <> 'completed';

  -- to-dos go back to "anyone"
  UPDATE public.trip_actions SET assigned_to = NULL, who_mode = 'anyone' WHERE assigned_to = p_user AND completed_at IS NULL;
  UPDATE public.trip_checklists SET assigned_to = NULL WHERE assigned_to = p_user AND done IS NOT TRUE;
  DELETE FROM public.trip_action_reminders WHERE user_id = p_user;

  -- travel and plans that were theirs alone; on shared ones they are taken off the list
  DELETE FROM public.trip_timeline_events WHERE participant_ids = ARRAY[p_user];
  UPDATE public.trip_timeline_events SET participant_ids = array_remove(participant_ids, p_user) WHERE p_user = ANY (participant_ids);

  -- private things
  DELETE FROM public.chat_actions WHERE user_id = p_user;
  DELETE FROM public.trip_chat_messages WHERE thread_user_id = p_user OR user_id = p_user;
  DELETE FROM public.trip_chat_threads WHERE user_id = p_user;
  DELETE FROM public.ai_proposals WHERE created_by = p_user AND status = 'pending';
  UPDATE public.ai_proposals SET source_text = NULL WHERE created_by = p_user;
  UPDATE public.ai_usage SET user_id = NULL WHERE user_id = p_user;
  UPDATE public.client_errors SET user_id = NULL WHERE user_id = p_user;
  DELETE FROM public.ai_budget_reservations WHERE user_id = p_user;
  DELETE FROM public.rate_limits WHERE user_id = p_user;
  DELETE FROM public.announcement_dismissals WHERE user_id = p_user;
  DELETE FROM public.notifications WHERE user_id = p_user;
  DELETE FROM public.payment_confirm_tokens WHERE receiver_id = p_user;
  DELETE FROM public.receipt_claim_tokens WHERE user_id = p_user;
  UPDATE public.admin_audit_log SET detail = NULL WHERE target_user_id = p_user;

  -- tables of other packages in the same release, which may or may not be there: private calendar links and structured payment details
  IF to_regclass('public.calendar_feed_links') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.calendar_feed_links WHERE user_id = $1' USING p_user;
  END IF;

  -- invite links they made are switched off
  UPDATE public.invitations SET status = 'expired', revoked_at = now(), revoked_by = p_actor, expires_at = least(coalesce(expires_at, now()), now())
   WHERE created_by = p_user AND revoked_at IS NULL AND status::text <> 'completed';

  -- off every unfinished trip the way "Leave trip" does it (places freed, to-dos released, the activity line). Where leaving refuses (the only organiser of a trip
  -- nobody else is on, or a test account removed with money on it) the update below still takes the place away. Finished trips keep the place.
  FOR v_trip IN
    SELECT p.trip_id FROM public.trip_participants p JOIN public.trips t ON t.id = p.trip_id
     WHERE p.user_id = p_user AND p.active AND t.status::text <> 'trip_completed' AND t.end_date >= CURRENT_DATE ORDER BY p.trip_id
  LOOP
    PERFORM public._do_leave(v_trip, p_user);
  END LOOP;

  -- memberships: off every unfinished trip; finished trips keep the place (the history reads as it was, under the new name). The role is left alone: an inactive
  -- place carries no rights, and the role guard refuses changes made without a signed-in organiser.
  UPDATE public.trip_participants p SET
      active = CASE WHEN t.status::text = 'trip_completed' OR t.end_date < CURRENT_DATE THEN p.active ELSE false END,
      confirmation_note = NULL, conditional_type = 'none', conditional_date = NULL, conditional_user_ids = NULL,
      waitlist_offer_expires_at = NULL, reminders_muted = true
    FROM public.trips t WHERE t.id = p.trip_id AND p.user_id = p_user;

  -- the row everybody else reads (the name trigger above updates frozen balance snapshots)
  UPDATE public.users SET
      full_name = v_gone, first_name = v_gone, last_name = NULL, email = 'deleted-' || id::text || '@deleted.invalid',
      avatar_url = NULL, avatar_data = jsonb_build_object('emoji', '👤', 'accessory', NULL, 'bgColor', '#9ca3af'),
      payment_details = NULL, email_notifications_enabled = false, time_zone = NULL, time_zone_manual = false, deleted_at = now()
   WHERE id = p_user;

  -- after the row above on purpose: emptying payment_details fires the payment package's "details changed" trigger, which would put a row straight back
  IF to_regclass('public.payment_handles') IS NOT NULL THEN
    EXECUTE 'DELETE FROM public.payment_handles WHERE user_id = $1' USING p_user;
  END IF;

  INSERT INTO public.account_deletions (user_id, requested_by, actor) VALUES (p_user, CASE WHEN p_actor = p_user THEN 'self' ELSE 'admin' END, p_actor);

  RETURN jsonb_build_object('ok', true, 'already', false, 'kept_receipts', public._account_kept_receipts(p_user));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. People to add: not deleted accounts (body of 20261222140000 plus one condition)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_addable_people(p_trip_id uuid)
 RETURNS TABLE(id uuid, full_name text, first_name text, last_name text, avatar_url text, avatar_data jsonb, was_removed boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  RETURN QUERY
  SELECT u.id, u.full_name, u.first_name, u.last_name, u.avatar_url, u.avatar_data,
         EXISTS (SELECT 1 FROM public.trip_participants r WHERE r.trip_id = p_trip_id AND r.user_id = u.id AND NOT r.active)
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = u.id AND a.active)
    AND (
      public.is_admin(v_uid)
      OR EXISTS (
        SELECT 1 FROM public.trip_participants mine
        JOIN public.trip_participants theirs ON theirs.trip_id = mine.trip_id
        WHERE mine.user_id = v_uid AND mine.active AND theirs.user_id = u.id AND theirs.active
      )
    )
  ORDER BY lower(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.first_name), ''), 'zzz')), u.id;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The device's time zone does not overwrite one the person chose (body of 20261221110000 plus the manual check)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_my_time_zone(p_tz text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tz text := nullif(btrim(p_tz), '');
  v_old text;
  v_manual boolean;
  v_deleted timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF v_tz IS NOT NULL AND NOT public._is_valid_time_zone(v_tz) THEN
    RAISE EXCEPTION 'That time zone is not one we know. Pick it from the list (for example Europe/London or Asia/Tokyo).' USING ERRCODE = '22023', HINT = 'bad_time_zone';
  END IF;
  SELECT u.time_zone, u.time_zone_manual, u.deleted_at INTO v_old, v_manual, v_deleted FROM public.users u WHERE u.id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your profile could not be found.' USING ERRCODE = '42501', HINT = 'no_profile';
  END IF;
  IF v_manual OR v_deleted IS NOT NULL THEN
    RETURN v_old;
  END IF;
  IF v_old IS DISTINCT FROM v_tz THEN
    UPDATE public.users u SET time_zone = v_tz WHERE u.id = v_uid;
  END IF;
  RETURN v_tz;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.guard_account_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_deleted_participant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_snapshot_names() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_auth_user_deleted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_trip_ids(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_is_test_only(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_blockers(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._account_kept_receipts(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_account(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_account(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.account_deletion_check() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_deletion_check() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.list_addable_people(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_addable_people(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_my_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_time_zone(text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  v_exp uuid;
  v_before text;
  v_after text;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
  v_fail boolean := false;
  v_msg text;
  p uuid;
BEGIN
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.trips WHERE id = v_trip) THEN
      RAISE EXCEPTION 'test trip not found';
    END IF;
    FOREACH p IN ARRAY ARRAY[a, b] LOOP
      INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
      INSERT INTO public.trip_participants (trip_id, user_id, role, active) VALUES (v_trip, p, 'participant', true);
    END LOOP;
    INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description) VALUES (v_trip, b, 20, (SELECT base_currency FROM public.trips WHERE id = v_trip), 'rehearsal') RETURNING id INTO v_exp;
    INSERT INTO public.expense_splits (expense_id, user_id, amount) VALUES (v_exp, a, 10), (v_exp, b, 10);

    v_r := public.delete_account(a, a);
    v_out := v_out || jsonb_build_object('refused_while_owing', (v_r ->> 'ok') = 'false' AND v_r -> 'blockers' @> '[{"kind":"balance"}]');
    INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at) VALUES (v_trip, a, b, 10, (SELECT base_currency FROM public.trips WHERE id = v_trip), 'confirmed', a, now());
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_before FROM public.trip_ledger_minor(v_trip) l;
    v_r := public.delete_account(a, a);
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.user_id), '[]')::text INTO v_after FROM public.trip_ledger_minor(v_trip) l;
    v_out := v_out || jsonb_build_object('deleted', (v_r ->> 'ok') = 'true', 'balances_unchanged', v_before = v_after,
      'anonymous', EXISTS (SELECT 1 FROM public.users WHERE id = a AND full_name = 'Former member' AND deleted_at IS NOT NULL));
    DELETE FROM auth.users WHERE id = a;
    v_out := v_out || jsonb_build_object('row_and_money_stay_after_login_deleted',
      EXISTS (SELECT 1 FROM public.users WHERE id = a) AND EXISTS (SELECT 1 FROM public.expense_splits WHERE expense_id = v_exp AND user_id = a));
    BEGIN
      DELETE FROM auth.users WHERE id = b;
      v_out := v_out || jsonb_build_object('payer_login_delete_refused', false);
    EXCEPTION WHEN foreign_key_violation THEN
      v_out := v_out || jsonb_build_object('payer_login_delete_refused', EXISTS (SELECT 1 FROM public.expenses WHERE id = v_exp));
    END;
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLSTATE || ' ' || left(SQLERRM, 200);
    v_out := v_out || jsonb_build_object('error', v_msg);
  END;
  v_fail := v_msg IS NOT NULL OR v_out::text LIKE '%false%';
  RAISE EXCEPTION 'REHEARSAL % %', CASE WHEN v_fail THEN 'FAIL' ELSE 'PASS' END, v_out::text;
END
$rh$;

ROLLBACK;
