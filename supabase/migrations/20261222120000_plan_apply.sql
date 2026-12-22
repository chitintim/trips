SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Plan apply (W3-B): server-side "already applied" state for AI proposals, one event per decided option, and a check-out date on bookings.
--
-- WHAT IT ADDS (nothing is removed or changed for existing rows; every old client keeps working):
--   1. public.ai_proposals.applied_keys jsonb NOT NULL DEFAULT '[]'      the list of actions of a proposal that have been claimed / applied: [ { "key": <idempotency key>, "at": <time>, "created_id": <uuid or absent> } ].
--      Until now this lived only in the approver's browser (localStorage), so a second device or a second organiser applied the same proposal again and made duplicates.
--   2. public.claim_proposal_action(p_proposal_id uuid, p_key text) RETURNS boolean      atomic: true = "you may write this action now" (the key was added), false = "already claimed, do not write".
--      public.release_proposal_action(p_proposal_id uuid, p_key text) RETURNS boolean    gives a claim back when the write FAILED, so the card can be tried again (a claim that already has a created_id is never released).
--      public.record_proposal_created(p_proposal_id uuid, p_key text, p_created_id uuid) RETURNS boolean   stores the id the action created, so a later action that points at it ("ref:<key>") still resolves after a reload or on another device.
--      public._assert_proposal_editor(p_proposal_id uuid) RETURNS uuid    internal: locks the proposal row and checks the caller may review it; returns the trip id. Nobody but the other three can call it.
--      WHO MAY CALL: the person who created the proposal, an organiser of its trip (active), or a site admin. The same people the existing UPDATE policy lets review it, plus the site admin the app already treats as an organiser.
--   3. a UNIQUE index on public.trip_timeline_events (trip_id, source_option_id) WHERE source_option_id IS NOT NULL: one plan event per decided option ("Put it on the plan" could run twice and make two).
--      Per trip, so that nothing written on one trip can ever block another; and a new trigger (guard_timeline_source_option) refuses a plan event that points at an option of a different trip.
--      The migration REFUSES to apply while duplicates exist (it never deletes anything): see supabase/rehearsal/20261222120000_plan_apply_preflight.sql group B for the list to sort out by hand first.
--   4. public.bookings.end_date date NULL      the last day of a stay / journey (an accommodation banner ran to the end of the trip because no such column existed). Nothing is backfilled; the app falls back to "one night" when it is empty.
--
-- BACKWARD COMPATIBLE: an old client never names applied_keys or end_date; `select *` gains two fields and that is all. An old client that inserts a second event for the same option is refused by the new index (a plain
--   duplicate-key error); the new front end looks first and never tries.
-- RE-RUNNABLE: IF NOT EXISTS / CREATE OR REPLACE only. Grants are at the end. ROLLBACK is at the bottom of this file (a comment block).

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_bad text;
  v_dupes integer;
BEGIN
  IF to_regclass('public.ai_proposals') IS NULL OR to_regclass('public.trip_timeline_events') IS NULL OR to_regclass('public.bookings') IS NULL OR to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'plan apply migration: ai_proposals / trip_timeline_events / bookings / users are missing; this is not the expected database';
  END IF;
  IF to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL THEN
    RAISE EXCEPTION 'plan apply migration: is_trip_organizer(uuid, uuid) and is_admin(uuid) must exist';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_bad FROM (VALUES
      ('ai_proposals', 'id', 'uuid'), ('ai_proposals', 'trip_id', 'uuid'), ('ai_proposals', 'created_by', 'uuid'), ('ai_proposals', 'status', 'text'), ('ai_proposals', 'actions', 'jsonb'),
      ('trip_timeline_events', 'source_option_id', 'uuid'), ('trip_timeline_events', 'trip_id', 'uuid'),
      ('bookings', 'id', 'uuid'), ('bookings', 'booking_date', 'date')) AS x(t, c, ty)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c AND k.data_type = x.ty);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'plan apply migration: expected columns are missing or have another type: %', v_bad;
  END IF;
  -- a column of the same name but another type would be silently kept by ADD COLUMN IF NOT EXISTS
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ai_proposals' AND column_name = 'applied_keys' AND data_type <> 'jsonb') THEN
    RAISE EXCEPTION 'plan apply migration: ai_proposals.applied_keys already exists with another type';
  END IF;
  IF to_regprocedure('public.save_booking(jsonb,jsonb,jsonb,uuid,timestamptz,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'plan apply migration: save_booking is missing; apply 20261222090000_atomic_creates.sql first';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'end_date' AND data_type <> 'date') THEN
    RAISE EXCEPTION 'plan apply migration: bookings.end_date already exists with another type';
  END IF;
  -- the function names must be free, or already ours (same signature)
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'claim_proposal_action' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'release_proposal_action' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'record_proposal_created' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid, p_key text, p_created_id uuid')
     OR EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = '_assert_proposal_editor' AND pg_get_function_identity_arguments(p.oid) <> 'p_proposal_id uuid') THEN
    RAISE EXCEPTION 'plan apply migration: one of the proposal function names is already taken by a function with a different signature';
  END IF;
  -- the index: refuse while one decided option already has two events (never delete anything here)
  IF EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'trip_timeline_events_source_option_uidx'
             AND indexdef NOT ILIKE '%UNIQUE%(trip_id, source_option_id)%WHERE%source_option_id IS NOT NULL%') THEN
    RAISE EXCEPTION 'plan apply migration: an index named trip_timeline_events_source_option_uidx already exists with another definition';
  END IF;
  SELECT count(*) INTO v_dupes FROM (SELECT source_option_id FROM public.trip_timeline_events WHERE source_option_id IS NOT NULL GROUP BY trip_id, source_option_id HAVING count(*) > 1) d;
  IF v_dupes > 0 THEN
    RAISE EXCEPTION 'plan apply migration: % decided option(s) already have more than one plan event. Merge or delete the extra events first (supabase/rehearsal/20261222120000_plan_apply_preflight.sql, group B lists them), then apply again.', v_dupes;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.ai_proposals ADD COLUMN IF NOT EXISTS applied_keys jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS end_date date;

COMMENT ON COLUMN public.ai_proposals.applied_keys IS 'Actions of this proposal already claimed or applied: [{"key": idempotency key, "at": time, "created_id": uuid of the row it created, when it created one}]. Written only through claim_proposal_action / release_proposal_action / record_proposal_created.';
COMMENT ON COLUMN public.bookings.end_date IS 'Last day of the stay or journey (inclusive). Empty = unknown; the plan then shows one night after booking_date.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. One plan event per decided option
-- ---------------------------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS trip_timeline_events_source_option_uidx
  ON public.trip_timeline_events (trip_id, source_option_id)
  WHERE source_option_id IS NOT NULL;

-- A plan event may only point at an option of its own trip (the table policies check the event's trip, not the option's). Existing rows are not re-checked.
CREATE OR REPLACE FUNCTION public.guard_timeline_source_option()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NEW.source_option_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections s ON s.id = o.section_id
                                                   WHERE o.id = NEW.source_option_id AND s.trip_id IS DISTINCT FROM NEW.trip_id) THEN
    RAISE EXCEPTION 'That option belongs to a different trip.' USING ERRCODE = '23514', HINT = 'wrong_trip';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS guard_timeline_source_option ON public.trip_timeline_events;
CREATE TRIGGER guard_timeline_source_option BEFORE INSERT OR UPDATE OF source_option_id, trip_id ON public.trip_timeline_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_timeline_source_option();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Claiming the actions of a proposal
-- ---------------------------------------------------------------------------------------------------------------------
-- Locks the proposal row (so two devices are served one after the other) and checks the caller. Returns the trip id.
CREATE OR REPLACE FUNCTION public._assert_proposal_editor(p_proposal_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
  v_creator uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in to do that.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  SELECT p.trip_id, p.created_by INTO v_trip, v_creator FROM public.ai_proposals p WHERE p.id = p_proposal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That suggestion no longer exists.' USING ERRCODE = 'P0002', HINT = 'proposal_not_found';
  END IF;
  IF v_uid IS DISTINCT FROM v_creator AND NOT public.is_trip_organizer(v_trip, v_uid) AND NOT public.is_admin(v_uid) THEN
    RAISE EXCEPTION 'Only the person who asked for this, or an organiser, can approve it.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  RETURN v_trip;
END
$$;

CREATE OR REPLACE FUNCTION public.claim_proposal_action(p_proposal_id uuid, p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
BEGIN
  IF p_key IS NULL OR length(btrim(p_key)) = 0 OR length(p_key) > 128 THEN
    RAISE EXCEPTION 'That change has no usable key.' USING ERRCODE = '22023', HINT = 'bad_key';
  END IF;
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_keys) e WHERE (CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key) THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_keys || jsonb_build_array(jsonb_build_object('key', p_key, 'at', now())) WHERE id = p_proposal_id;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.release_proposal_action(p_proposal_id uuid, p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
  v_kept jsonb;
BEGIN
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  -- a claim that already recorded the row it made is a finished write: it is never given back
  SELECT coalesce(jsonb_agg(e ORDER BY o), '[]'::jsonb) INTO v_kept
    FROM jsonb_array_elements(v_keys) WITH ORDINALITY AS t(e, o)
   WHERE NOT ((CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key AND NOT (jsonb_typeof(e) = 'object' AND e ? 'created_id'));
  IF v_kept = v_keys THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_kept WHERE id = p_proposal_id;
  RETURN true;
END
$$;

CREATE OR REPLACE FUNCTION public.record_proposal_created(p_proposal_id uuid, p_key text, p_created_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_keys jsonb;
  v_new jsonb;
BEGIN
  IF p_created_id IS NULL THEN
    RAISE EXCEPTION 'There is no id to record.' USING ERRCODE = '22023', HINT = 'bad_id';
  END IF;
  PERFORM public._assert_proposal_editor(p_proposal_id);
  SELECT CASE WHEN jsonb_typeof(applied_keys) = 'array' THEN applied_keys ELSE '[]'::jsonb END INTO v_keys FROM public.ai_proposals WHERE id = p_proposal_id;
  SELECT coalesce(jsonb_agg(
           CASE WHEN (CASE WHEN jsonb_typeof(e) = 'object' THEN e ->> 'key' ELSE e #>> '{}' END) = p_key
                THEN (CASE WHEN jsonb_typeof(e) = 'object' THEN e ELSE jsonb_build_object('key', e #>> '{}') END) || jsonb_build_object('created_id', p_created_id)
                ELSE e END ORDER BY o), '[]'::jsonb) INTO v_new
    FROM jsonb_array_elements(v_keys) WITH ORDINALITY AS t(e, o);
  IF v_new = v_keys THEN
    RETURN false;
  END IF;
  UPDATE public.ai_proposals SET applied_keys = v_new WHERE id = p_proposal_id;
  RETURN true;
END
$$;

COMMENT ON FUNCTION public.claim_proposal_action(uuid, text) IS 'Atomically marks one action of an AI proposal as being applied. true = the caller may write it now; false = it was already claimed (by this or another device).';
COMMENT ON FUNCTION public.release_proposal_action(uuid, text) IS 'Gives a claim back after a failed write so the action can be tried again. A claim that already has a created_id stays.';
COMMENT ON FUNCTION public.record_proposal_created(uuid, text, uuid) IS 'Stores the id of the row an action created, so later actions that refer to it with ref:<key> still resolve after a reload.';
COMMENT ON FUNCTION public._assert_proposal_editor(uuid) IS 'Internal: locks the proposal and checks the caller may review it (creator, trip organiser or site admin). Returns the trip id.';

-- ---------------------------------------------------------------------------------------------------------------------
-- save_booking (from 20261222090000_atomic_creates.sql, which must be applied first): the same function, now also saving end_date
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_booking(p_booking jsonb, p_event jsonb, p_expense jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL, p_options jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['trip_id', 'option_id', 'title', 'vendor', 'confirmation_ref', 'amount', 'currency', 'booking_date', 'end_date', 'cancellation_deadline', 'refundable', 'status', 'document_url', 'notes', 'place_id'];
  v_event_allowed constant text[] := ARRAY['id', 'title', 'event_date', 'start_time', 'end_time', 'all_day', 'description', 'category', 'location', 'participant_ids', 'metadata', 'sort_order', 'place_id'];
  v_unknown text;
  v_old public.bookings%ROWTYPE;
  v_new public.bookings%ROWTYPE;
  v_ev public.trip_timeline_events%ROWTYPE;
  v_exists boolean;
  v_trip uuid;
  v_event_id uuid;
  v_expense_id uuid;
  v_exp_res jsonb;
  v_exp_body jsonb;
  v_n integer;
  v_remove_exp boolean := false;
  v_remove_ev boolean := false;
  v_old_exp uuid;
  v_old_ev uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save a booking.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'This booking has no id. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF p_booking IS NULL OR jsonb_typeof(p_booking) <> 'object' THEN
    RAISE EXCEPTION 'That booking could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF (p_event IS NOT NULL AND jsonb_typeof(p_event) NOT IN ('object', 'null')) OR (p_expense IS NOT NULL AND jsonb_typeof(p_expense) NOT IN ('object', 'null'))
     OR (p_options IS NOT NULL AND jsonb_typeof(p_options) NOT IN ('object', 'null')) THEN
    RAISE EXCEPTION 'That booking could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF jsonb_typeof(p_event) = 'null' THEN p_event := NULL; END IF;
  IF jsonb_typeof(p_expense) = 'null' THEN p_expense := NULL; END IF;
  IF jsonb_typeof(p_options) = 'null' THEN p_options := NULL; END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_booking) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NULL AND p_event IS NOT NULL THEN
    SELECT k INTO v_unknown FROM jsonb_object_keys(p_event) AS k WHERE k <> ALL (v_event_allowed) LIMIT 1;
  END IF;
  IF v_unknown IS NULL AND p_expense IS NOT NULL THEN
    SELECT k INTO v_unknown FROM jsonb_object_keys(p_expense) AS k WHERE k NOT IN ('id', 'expense', 'splits') LIMIT 1;
  END IF;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That booking has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF p_expense IS NOT NULL AND (NOT (p_expense ? 'id') OR jsonb_typeof(p_expense -> 'expense') <> 'object') THEN
    RAISE EXCEPTION 'The expense for this booking could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF p_options IS NOT NULL THEN
    v_remove_exp := coalesce((p_options ->> 'remove_expense')::boolean, false);
    v_remove_ev := coalesce((p_options ->> 'remove_event')::boolean, false);
  END IF;

  SELECT * INTO v_old FROM public.bookings b WHERE b.id = p_client_id;
  v_exists := FOUND;

  -- replay of a create
  IF v_exists AND p_expected_updated_at IS NULL THEN
    IF v_old.booked_by = v_uid AND (NOT (p_booking ? 'trip_id') OR (p_booking ->> 'trip_id') = v_old.trip_id::text) AND public._can_manage_trip(v_old.trip_id, v_uid) THEN
      RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'expense_id', v_old.expense_id, 'timeline_event_id', v_old.timeline_event_id, 'updated_at', v_old.updated_at);
    END IF;
    RAISE EXCEPTION 'That booking already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  IF v_exists THEN
    -- ---- EDIT
    SELECT * INTO v_old FROM public.bookings b WHERE b.id = p_client_id FOR UPDATE;
    v_trip := v_old.trip_id;
    IF p_booking ? 'trip_id' AND (p_booking ->> 'trip_id') IS DISTINCT FROM v_trip::text THEN
      RAISE EXCEPTION 'A booking cannot be moved to another trip.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END IF;
    IF NOT public._can_manage_trip(v_trip, v_uid) THEN
      RAISE EXCEPTION 'Only an organiser can change a booking.' USING ERRCODE = '42501', HINT = 'not_organizer';
    END IF;
    IF v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      -- the same edit sent twice: the expense it was making is already linked, so this is a replay and not a clash
      IF p_expense IS NOT NULL AND v_old.expense_id IS NOT NULL AND (p_expense ->> 'id') = v_old.expense_id::text THEN
        RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'expense_id', v_old.expense_id, 'timeline_event_id', v_old.timeline_event_id, 'updated_at', v_old.updated_at);
      END IF;
      RAISE EXCEPTION 'Someone else changed this booking while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
    END IF;
    BEGIN
      v_new := jsonb_populate_record(v_old, p_booking - 'trip_id');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that booking could not be read (a date, a number or a yes / no). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END;
    v_new.id := v_old.id; v_new.trip_id := v_old.trip_id; v_new.booked_by := v_old.booked_by; v_new.expense_id := v_old.expense_id; v_new.timeline_event_id := v_old.timeline_event_id;
  ELSE
    -- ---- CREATE
    BEGIN
      v_trip := (p_booking ->> 'trip_id')::uuid;
      v_new := jsonb_populate_record(NULL::public.bookings, p_booking);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that booking could not be read (a date, a number or a yes / no). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END;
    IF v_trip IS NULL THEN
      RAISE EXCEPTION 'That booking is not linked to a trip. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END IF;
    IF NOT public._can_manage_trip(v_trip, v_uid) THEN
      RAISE EXCEPTION 'Only an organiser can add a booking.' USING ERRCODE = '42501', HINT = 'not_organizer';
    END IF;
    v_new.id := p_client_id; v_new.trip_id := v_trip; v_new.booked_by := v_uid; v_new.status := coalesce(v_new.status, 'reserved'); v_new.expense_id := NULL; v_new.timeline_event_id := NULL;
  END IF;

  -- ---- values
  v_new.title := btrim(v_new.title);
  IF v_new.title IS NULL OR v_new.title = '' OR char_length(v_new.title) > 200 THEN
    RAISE EXCEPTION 'Say what was booked, in 200 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF v_new.amount IS NOT NULL AND (v_new.amount < 0 OR v_new.amount >= 1000000000) THEN
    RAISE EXCEPTION 'The amount must be 0 or more and under 1,000,000,000.' USING ERRCODE = '22023', HINT = 'bad_amount';
  END IF;
  IF v_new.end_date IS NOT NULL AND (v_new.booking_date IS NULL OR v_new.end_date < v_new.booking_date) THEN
    RAISE EXCEPTION 'The end date must be on or after the date of the stay or travel.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF v_new.currency IS NOT NULL AND v_new.currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF v_new.status NOT IN ('reserved', 'paid', 'cancelled') THEN
    RAISE EXCEPTION 'That booking status is not one we know.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;

  -- ---- write the booking
  IF NOT v_exists THEN
    INSERT INTO public.bookings (id, trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date, end_date, cancellation_deadline, refundable, status, document_url, place_id, notes)
    VALUES (v_new.id, v_new.trip_id, v_new.option_id, v_new.title, v_new.vendor, v_new.confirmation_ref, v_uid, v_new.amount, v_new.currency, v_new.booking_date, v_new.end_date, v_new.cancellation_deadline,
            coalesce(v_new.refundable, false), v_new.status, v_new.document_url, v_new.place_id, v_new.notes)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN
      SELECT * INTO v_old FROM public.bookings b WHERE b.id = p_client_id;
      IF FOUND AND v_old.booked_by = v_uid AND v_old.trip_id = v_trip THEN
        RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'expense_id', v_old.expense_id, 'timeline_event_id', v_old.timeline_event_id, 'updated_at', v_old.updated_at);
      END IF;
      RAISE EXCEPTION 'That booking already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
    END IF;
  ELSE
    UPDATE public.bookings b SET
      option_id = v_new.option_id, title = v_new.title, vendor = v_new.vendor, confirmation_ref = v_new.confirmation_ref, amount = v_new.amount, currency = v_new.currency,
      booking_date = v_new.booking_date, end_date = v_new.end_date, cancellation_deadline = v_new.cancellation_deadline, refundable = v_new.refundable, status = v_new.status, document_url = v_new.document_url,
      place_id = v_new.place_id, notes = v_new.notes, updated_at = now()
    WHERE b.id = v_old.id;
  END IF;

  v_old_exp := CASE WHEN v_exists THEN v_old.expense_id ELSE NULL END;
  v_old_ev := CASE WHEN v_exists THEN v_old.timeline_event_id ELSE NULL END;

  -- ---- cancelling: remove what the organiser chose to remove (the links clear themselves: ON DELETE SET NULL)
  IF v_remove_exp AND v_old_exp IS NOT NULL THEN
    IF public._trip_frozen_for_write(v_trip) THEN
      RAISE EXCEPTION 'Balances are frozen while people settle up, so expenses can''t be added or changed. An organizer can unfreeze them in Settle up.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    DELETE FROM public.expenses e WHERE e.id = v_old_exp AND e.trip_id = v_trip;
    v_old_exp := NULL;
  END IF;
  IF v_remove_ev AND v_old_ev IS NOT NULL THEN
    DELETE FROM public.trip_timeline_events t WHERE t.id = v_old_ev AND t.trip_id = v_trip;
    v_old_ev := NULL;
  END IF;

  -- ---- the plan event
  v_event_id := v_old_ev;
  IF p_event IS NOT NULL AND v_old_ev IS NULL THEN
    BEGIN
      v_ev := jsonb_populate_record(NULL::public.trip_timeline_events, p_event - 'id');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in the plan entry for this booking could not be read (a date or a time). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END;
    IF v_ev.event_date IS NULL OR v_ev.title IS NULL OR btrim(v_ev.title) = '' THEN
      RAISE EXCEPTION 'The plan entry for this booking needs a title and a day.' USING ERRCODE = '22023', HINT = 'bad_booking';
    END IF;
    v_event_id := coalesce((p_event ->> 'id')::uuid, gen_random_uuid());
    INSERT INTO public.trip_timeline_events (id, trip_id, event_date, start_time, end_time, all_day, title, description, category, location, participant_ids, metadata, sort_order, created_by, place_id)
    VALUES (v_event_id, v_trip, v_ev.event_date, v_ev.start_time, v_ev.end_time, v_ev.all_day, btrim(v_ev.title), v_ev.description, coalesce(v_ev.category, 'other'::public.timeline_event_category),
            v_ev.location, v_ev.participant_ids, coalesce(v_ev.metadata, '{}'::jsonb), coalesce(v_ev.sort_order, 0), v_uid, v_ev.place_id)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    -- an id that is already a plan entry of ANOTHER trip must not end up linked to this booking
    IF v_n = 0 AND NOT EXISTS (SELECT 1 FROM public.trip_timeline_events t WHERE t.id = v_event_id AND t.trip_id = v_trip) THEN
      RAISE EXCEPTION 'The plan entry for this booking could not be added. Reload the page and try again.' USING ERRCODE = 'P0001', HINT = 'exists';
    END IF;
  END IF;

  -- ---- the expense, through the same function the expense editor uses (frozen trip, split sum, payer and member rules all apply; any refusal rolls the whole booking back)
  v_expense_id := v_old_exp;
  IF p_expense IS NOT NULL AND v_old_exp IS NULL THEN
    v_expense_id := (p_expense ->> 'id')::uuid;
    v_exp_body := (p_expense -> 'expense') || jsonb_build_object('trip_id', v_trip, 'booking_id', v_new.id);
    v_exp_res := public.save_expense(v_exp_body, CASE WHEN jsonb_typeof(p_expense -> 'splits') = 'array' THEN p_expense -> 'splits' ELSE NULL END, v_expense_id, NULL);
  END IF;

  -- ---- the back-links
  IF v_event_id IS DISTINCT FROM v_old_ev OR v_expense_id IS DISTINCT FROM v_old_exp THEN
    UPDATE public.bookings b SET timeline_event_id = v_event_id, expense_id = v_expense_id, updated_at = now() WHERE b.id = v_new.id;
  END IF;

  SELECT b.updated_at INTO v_new.updated_at FROM public.bookings b WHERE b.id = v_new.id;
  RETURN jsonb_build_object('id', v_new.id, 'created', NOT v_exists, 'replayed', false, 'expense_id', v_expense_id, 'timeline_event_id', v_event_id, 'updated_at', v_new.updated_at);
END
$$;
REVOKE ALL ON FUNCTION public.save_booking(jsonb, jsonb, jsonb, uuid, timestamptz, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_booking(jsonb, jsonb, jsonb, uuid, timestamptz, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.claim_proposal_action(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_proposal_action(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.release_proposal_action(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_proposal_action(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.record_proposal_created(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_proposal_created(uuid, text, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_timeline_source_option() FROM PUBLIC, anon, authenticated;
-- the helper is only ever called by the three functions above (they run as their owner), never by a client
REVOKE ALL ON FUNCTION public._assert_proposal_editor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._assert_proposal_editor(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------------------------------------
-- ROLLBACK (paste by hand; nothing here runs): the new front end stops claiming and looks at localStorage only, the plan falls back to one night.
--   DROP FUNCTION IF EXISTS public.claim_proposal_action(uuid, text);
--   DROP FUNCTION IF EXISTS public.release_proposal_action(uuid, text);
--   DROP FUNCTION IF EXISTS public.record_proposal_created(uuid, text, uuid);
--   DROP FUNCTION IF EXISTS public._assert_proposal_editor(uuid);
--   DROP INDEX IF EXISTS public.trip_timeline_events_source_option_uidx;
--   DROP TRIGGER IF EXISTS guard_timeline_source_option ON public.trip_timeline_events; DROP FUNCTION IF EXISTS public.guard_timeline_source_option();
--   ALTER TABLE public.ai_proposals DROP COLUMN IF EXISTS applied_keys;      -- loses the applied-state of proposals
--   re-run the save_booking statement of 20261222090000_atomic_creates.sql (it no longer names end_date), THEN:
--   ALTER TABLE public.bookings DROP COLUMN IF EXISTS end_date;              -- loses any check-out dates entered
-- ---------------------------------------------------------------------------------------------------------------------
