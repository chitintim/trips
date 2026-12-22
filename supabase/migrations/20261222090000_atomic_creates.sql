SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Atomic, repeat-safe saves beyond expenses (W2-E, "Atomic writes and idempotency").
--
--   public.redeem_invitation(p_code text) RETURNS jsonb                                 -> { invitation_id, trip_id, replayed }
--   public.create_trip_v2(p_trip jsonb, p_date_poll jsonb, p_client_id uuid) RETURNS uuid
--   public.save_booking(p_booking jsonb, p_event jsonb, p_expense jsonb, p_client_id uuid,
--                       p_expected_updated_at timestamptz DEFAULT NULL, p_options jsonb DEFAULT NULL) RETURNS jsonb
--                                                                                       -> { id, created, replayed, expense_id, timeline_event_id, updated_at }
--   public.save_question(p_section jsonb, p_options jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL) RETURNS jsonb
--                                                                                       -> { id, created, replayed, updated_at, option_ids }
--   public.put_on_plan(p_option_id uuid, p_event jsonb, p_client_id uuid) RETURNS jsonb  -> { id, created, replayed }
--
-- WHY (the same pattern save_expense set for expenses: one definer function, an id chosen by the app, plain error hints)
--   * Accepting an invitation was two calls (mark it used, then add the person to the trip). If the second failed the code was burned and "Try again" said the code was no longer valid
--     (BUG-PEOPLE-10); and a code another person had already used could still add someone to the trip. redeem_invitation does it in ONE transaction, for the signed-in person only.
--   * The create-trip wizard made the trip, then a date question, then its options, then a patch. A failure part-way left a trip behind and the next tap made a second one (BUG-PEOPLE-12).
--   * A booking was four separate writes (booking, plan event, expense with splits, back-link). A failure left half a booking and a retry made a duplicate (BUG-PLAN-03).
--   * A question and its options were two writes, and "Put it on the plan" could be done twice (two plan items for one decision, BUG-PLAN-08, LIVE-UX-01).
--   Every function here is all-or-nothing, and repeating the same request (a double tap, a retry after a dropped connection) can only ever make one thing.
--
-- HOW the ids work
--   p_client_id is the id of the thing being made (the trip, the booking, the question, the plan item). No row with that id = CREATE. The row exists and the caller made it and
--   p_expected_updated_at is NULL = a REPLAY of the same create: nothing is written and the answer says replayed = true. The row exists and p_expected_updated_at is given = EDIT, refused
--   with the hint 'stale' when the row changed since the editor loaded it. Anyone else's row with that id = 'exists' (a clash, never an overwrite).
--
-- WHO MAY CALL
--   signed-in people only (anon and PUBLIC are revoked). save_booking / save_question / put_on_plan need an organiser of the trip (or a site admin), the same people the table policies let write
--   those rows. create_trip_v2 is for anyone signed in (the caller becomes the organiser). redeem_invitation is for the caller's own account only: the person is auth.uid(), never an argument.
--
-- OLD CLIENTS
--   Nothing is removed or changed: mark_invitation_used / assign_user_to_trip / create_trip_with_participant stay as they are, and the table policies are not touched, so the deployed front end
--   keeps working. (The old invitation calls are retired in wave 4.)
--
-- ROLLBACK (nothing else depends on these, so dropping them is safe once the front end no longer calls them)
--   DROP FUNCTION IF EXISTS public.redeem_invitation(text); DROP FUNCTION IF EXISTS public.create_trip_v2(jsonb, jsonb, uuid);
--   DROP FUNCTION IF EXISTS public.save_booking(jsonb, jsonb, jsonb, uuid, timestamptz, jsonb); DROP FUNCTION IF EXISTS public.save_question(jsonb, jsonb, uuid, timestamptz);
--   DROP FUNCTION IF EXISTS public.put_on_plan(uuid, jsonb, uuid); DROP FUNCTION IF EXISTS public._can_manage_trip(uuid, uuid);
--   DROP TRIGGER IF EXISTS zz_row_version ON public.expenses; DROP TRIGGER IF EXISTS zz_row_version ON public.bookings; DROP TRIGGER IF EXISTS zz_row_version ON public.planning_sections;
--   DROP FUNCTION IF EXISTS public._bump_row_version();
--
-- RE-RUNNABLE: CREATE OR REPLACE, but ONLY until 20261222120000 / 20261222140000 are applied; after that this file refuses (they replace two of its functions). Safe to paste inside begin; ... commit;.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('invitations', 'id'), ('invitations', 'code'), ('invitations', 'trip_id'), ('invitations', 'max_uses'), ('invitations', 'current_uses'), ('invitations', 'expires_at'),
      ('invitations', 'used_by'), ('invitations', 'used_at'), ('invitations', 'status'),
      ('trips', 'id'), ('trips', 'name'), ('trips', 'location'), ('trips', 'start_date'), ('trips', 'end_date'), ('trips', 'status'), ('trips', 'created_by'), ('trips', 'is_public'),
      ('trips', 'chase_settings'), ('trips', 'time_zone'), ('trips', 'estimated_accommodation_cost'), ('trips', 'accommodation_cost_currency'), ('trips', 'base_currency'),
      ('trip_participants', 'trip_id'), ('trip_participants', 'user_id'), ('trip_participants', 'role'), ('trip_participants', 'active'), ('trip_participants', 'confirmation_status'),
      ('trip_participants', 'confirmed_at'), ('trip_participants', 'confirmation_note'), ('trip_participants', 'conditional_type'), ('trip_participants', 'conditional_date'),
      ('trip_participants', 'conditional_user_ids'), ('trip_participants', 'waitlist_offer_expires_at'),
      ('bookings', 'id'), ('bookings', 'trip_id'), ('bookings', 'title'), ('bookings', 'booked_by'), ('bookings', 'status'), ('bookings', 'expense_id'), ('bookings', 'timeline_event_id'),
      ('bookings', 'updated_at'), ('bookings', 'cancellation_deadline'), ('bookings', 'booking_date'),
      ('trip_timeline_events', 'id'), ('trip_timeline_events', 'trip_id'), ('trip_timeline_events', 'event_date'), ('trip_timeline_events', 'source_option_id'), ('trip_timeline_events', 'created_by'),
      ('planning_sections', 'id'), ('planning_sections', 'trip_id'), ('planning_sections', 'vote_deadline'), ('planning_sections', 'updated_at'),
      ('options', 'id'), ('options', 'section_id'), ('options', 'title'), ('options', 'order_index'), ('options', 'updated_at'),
      ('expenses', 'id'), ('expenses', 'booking_id'), ('users', 'id'), ('users', 'role')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'atomic creates migration: expected columns are missing: % (the time zones migration 20261221110000 must be applied first)', v_missing;
  END IF;
  IF to_regprocedure('public.save_expense(jsonb,jsonb,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'atomic creates migration: save_expense is missing (migration 20261221120000 must be applied first)';
  END IF;
  IF to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL OR to_regprocedure('public._trip_frozen_for_write(uuid)') IS NULL
     OR to_regprocedure('public._is_valid_time_zone(text)') IS NULL OR to_regprocedure('public.invitation_code_locked_out(text)') IS NULL THEN
    RAISE EXCEPTION 'atomic creates migration: is_trip_organizer / _trip_frozen_for_write / _is_valid_time_zone / invitation_code_locked_out are missing';
  END IF;
  IF to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'atomic creates migration: auth.uid() is missing';
  END IF;
  -- NEVER run this file again once 20261222120000 or 20261222140000 are applied: CREATE OR REPLACE would put back the older save_booking (no end date: the new app's bookings
  -- would be refused) and the older redeem_invitation (it accepts invite links that were switched off). Refused here, before anything is replaced.
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND ((p.proname = 'save_booking' AND p.prosrc ~ '\mend_date\M') OR (p.proname = 'redeem_invitation' AND p.prosrc ~ '\mmulti_use\M'))) THEN
    RAISE EXCEPTION 'atomic creates migration: a later migration (20261222120000 plan_apply or 20261222140000 people) has already replaced save_booking or redeem_invitation; running this file again would undo it';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (
        (p.proname = 'redeem_invitation' AND p.oid <> coalesce(to_regprocedure('public.redeem_invitation(text)')::oid, 0::oid))
     OR (p.proname = 'create_trip_v2' AND p.oid <> coalesce(to_regprocedure('public.create_trip_v2(jsonb,jsonb,uuid)')::oid, 0::oid))
     OR (p.proname = 'save_booking' AND p.oid <> coalesce(to_regprocedure('public.save_booking(jsonb,jsonb,jsonb,uuid,timestamptz,jsonb)')::oid, 0::oid))
     OR (p.proname = 'save_question' AND p.oid <> coalesce(to_regprocedure('public.save_question(jsonb,jsonb,uuid,timestamptz)')::oid, 0::oid))
     OR (p.proname = 'put_on_plan' AND p.oid <> coalesce(to_regprocedure('public.put_on_plan(uuid,jsonb,uuid)')::oid, 0::oid))
     OR (p.proname = '_can_manage_trip' AND p.oid <> coalesce(to_regprocedure('public._can_manage_trip(uuid,uuid)')::oid, 0::oid)))) THEN
    RAISE EXCEPTION 'atomic creates migration: one of redeem_invitation / create_trip_v2 / save_booking / save_question / put_on_plan / _can_manage_trip already exists with another signature; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Helper: may this person manage the trip's plan? An organiser (active) or a site admin.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._can_manage_trip(p_trip_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_uid IS NOT NULL AND (public.is_trip_organizer(p_trip_id, p_uid) OR EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin'))
$$;
REVOKE ALL ON FUNCTION public._can_manage_trip(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_manage_trip(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- redeem_invitation: use an invitation code, once, for the signed-in person, and put them on the trip. One transaction.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.redeem_invitation(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.invitations%ROWTYPE;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_replayed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to use an invitation.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF v_code = '' OR char_length(v_code) > 64 THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;
  IF public.invitation_code_locked_out(v_code) THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;

  -- lock the invitation: two people redeeming the same code at once take turns, so a single-use code is single-use
  SELECT * INTO v_inv FROM public.invitations i WHERE i.code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;

  IF v_inv.used_by IS NOT NULL AND v_inv.used_by = v_uid THEN
    -- the same person again (a retry, a double tap, a page reload): fine, and the trip place below is re-checked rather than trusted
    v_replayed := true;
  ELSIF v_inv.used_by IS NOT NULL THEN
    RAISE EXCEPTION 'This invitation has already been used. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_used';
  ELSE
    IF v_inv.expires_at IS NOT NULL AND v_inv.expires_at < now() THEN
        RAISE EXCEPTION 'This invitation has expired. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_expired';
    END IF;
    IF v_inv.current_uses >= coalesce(v_inv.max_uses, 1) THEN
        RAISE EXCEPTION 'This invitation has already been used. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_used';
    END IF;
    IF v_inv.trip_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_inv.trip_id AND tp.user_id = v_uid AND NOT tp.active) THEN
      -- an organiser took this person off the trip: an invitation does not undo that (the code stays unused)
      RAISE EXCEPTION 'You were taken off this trip. Ask an organiser to add you back.' USING ERRCODE = 'P0001', HINT = 'removed';
    END IF;
    UPDATE public.invitations i
       SET used_by = v_uid, used_at = now(), current_uses = i.current_uses + 1, status = 'pending_verification'::public.invitation_status
     WHERE i.id = v_inv.id;
  END IF;

  IF v_inv.trip_id IS NOT NULL THEN
    -- A new person starts as "no reply yet" (the column defaults). Someone who is already on the trip keeps their place, role and answer.
    INSERT INTO public.trip_participants (trip_id, user_id, role)
    VALUES (v_inv.trip_id, v_uid, 'participant')
    ON CONFLICT (trip_id, user_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('invitation_id', v_inv.id, 'trip_id', v_inv.trip_id, 'replayed', v_replayed);
END
$$;
REVOKE ALL ON FUNCTION public.redeem_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;
COMMENT ON FUNCTION public.redeem_invitation(text) IS 'Uses an invitation code for the signed-in person (never an argument): locks the invitation, refuses a code another person used, an expired one or a spent one, marks it used and adds the person to the trip, all in one transaction. The same person repeating it gets the same answer (replayed = true).';

-- ---------------------------------------------------------------------------------------------------------------------
-- create_trip_v2: the trip, its organiser, and (optionally) the "Trip dates" question with its options, in one transaction
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_trip_v2(p_trip jsonb, p_date_poll jsonb, p_client_id uuid)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['name', 'location', 'start_date', 'end_date', 'status', 'is_public', 'estimated_accommodation_cost', 'accommodation_cost_currency', 'time_zone'];
  v_unknown text;
  v_existing public.trips%ROWTYPE;
  v_name text;
  v_location text;
  v_start date;
  v_end date;
  v_status public.trip_status;
  v_public boolean;
  v_cost numeric;
  v_cost_cur text;
  v_tz text;
  v_section uuid;
  v_ranges jsonb;
  v_range jsonb;
  v_i integer := 0;
  v_option_title text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to create a trip.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'This trip has no id. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  IF p_trip IS NULL OR jsonb_typeof(p_trip) <> 'object' THEN
    RAISE EXCEPTION 'That trip could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  IF p_date_poll IS NOT NULL AND jsonb_typeof(p_date_poll) NOT IN ('object', 'null') THEN
    RAISE EXCEPTION 'The date choices could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_trip) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That trip has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;

  -- replay: this trip id exists already
  SELECT * INTO v_existing FROM public.trips t WHERE t.id = p_client_id;
  IF FOUND THEN
    IF v_existing.created_by = v_uid THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'That trip already exists. Reload the page and try again.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  BEGIN
    v_name := btrim(p_trip ->> 'name');
    v_location := btrim(p_trip ->> 'location');
    v_start := (p_trip ->> 'start_date')::date;
    v_end := (p_trip ->> 'end_date')::date;
    v_status := coalesce(nullif(p_trip ->> 'status', ''), 'gathering_interest')::public.trip_status;
    v_public := coalesce((p_trip ->> 'is_public')::boolean, false);
    v_cost := nullif(p_trip ->> 'estimated_accommodation_cost', '')::numeric;
    v_cost_cur := nullif(p_trip ->> 'accommodation_cost_currency', '');
    v_tz := nullif(btrim(coalesce(p_trip ->> 'time_zone', '')), '');
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that trip could not be read (a date, a number or the stage). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END;
  IF v_name IS NULL OR v_name = '' OR char_length(v_name) > 200 OR v_location IS NULL OR v_location = '' OR char_length(v_location) > 200 THEN
    RAISE EXCEPTION 'Give the trip a name and a place (200 characters at most each).' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  IF v_start IS NULL OR v_end IS NULL OR v_end < v_start THEN
    RAISE EXCEPTION 'Pick a start date and an end date that is the same day or later.' USING ERRCODE = '22023', HINT = 'bad_dates';
  END IF;
  IF v_cost IS NOT NULL AND (v_cost < 0 OR v_cost >= 1000000000) THEN
    RAISE EXCEPTION 'The rough cost must be a positive amount.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  IF v_cost_cur IS NOT NULL AND v_cost_cur !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_trip';
  END IF;
  IF v_tz IS NOT NULL AND NOT public._is_valid_time_zone(v_tz) THEN
    RAISE EXCEPTION 'That time zone is not one we know. Pick one from the list.' USING ERRCODE = '22023', HINT = 'bad_time_zone';
  END IF;

  INSERT INTO public.trips (id, name, location, start_date, end_date, status, is_public, created_by, estimated_accommodation_cost, accommodation_cost_currency, time_zone)
  VALUES (p_client_id, v_name, v_location, v_start, v_end, v_status, v_public, v_uid, v_cost, CASE WHEN v_cost IS NULL THEN NULL ELSE coalesce(v_cost_cur, 'GBP') END, v_tz)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    -- a parallel call with the same id won the race
    IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_client_id AND t.created_by = v_uid) THEN
      RETURN p_client_id;
    END IF;
    RAISE EXCEPTION 'That trip already exists. Reload the page and try again.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (p_client_id, v_uid, 'organizer') ON CONFLICT (trip_id, user_id) DO NOTHING;

  -- the optional "let the group choose the dates" question: { title?, description?, ranges: [ { start, end, title } ] }, at least two ranges
  IF p_date_poll IS NOT NULL AND jsonb_typeof(p_date_poll) = 'object' THEN
    v_ranges := p_date_poll -> 'ranges';
    IF v_ranges IS NULL OR jsonb_typeof(v_ranges) <> 'array' OR jsonb_array_length(v_ranges) < 2 OR jsonb_array_length(v_ranges) > 20 THEN
      RAISE EXCEPTION 'Add at least two date choices for the group.' USING ERRCODE = '22023', HINT = 'bad_date_poll';
    END IF;
    INSERT INTO public.planning_sections (trip_id, title, description, section_type, status, voting_method, order_index)
    VALUES (p_client_id, coalesce(nullif(btrim(p_date_poll ->> 'title'), ''), 'Trip dates'),
            coalesce(nullif(btrim(p_date_poll ->> 'description'), ''), 'When should we go? Answer with the dates that work for you.'),
            'activities', 'in_progress', 'single', 0)
    RETURNING id INTO v_section;
    FOR v_range IN SELECT value FROM jsonb_array_elements(v_ranges) LOOP
      BEGIN
        IF (v_range ->> 'start')::date IS NULL OR (v_range ->> 'end')::date IS NULL OR (v_range ->> 'end')::date < (v_range ->> 'start')::date THEN
          RAISE EXCEPTION 'x';
        END IF;
        v_option_title := coalesce(nullif(btrim(v_range ->> 'title'), ''), (v_range ->> 'start') || ' to ' || (v_range ->> 'end'));
        INSERT INTO public.options (section_id, title, order_index, metadata)
        VALUES (v_section, left(v_option_title, 200), v_i, jsonb_build_object('date_range', jsonb_build_object('start', v_range ->> 'start', 'end', v_range ->> 'end')));
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'One of the date choices is not a valid range. Check the dates and try again.' USING ERRCODE = '22023', HINT = 'bad_date_poll';
      END;
      v_i := v_i + 1;
    END LOOP;
    UPDATE public.trips t SET chase_settings = coalesce(t.chase_settings, '{}'::jsonb) || jsonb_build_object('dates_pending', true, 'dates_section_id', v_section) WHERE t.id = p_client_id;
  END IF;

  RETURN p_client_id;
END
$$;
REVOKE ALL ON FUNCTION public.create_trip_v2(jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_trip_v2(jsonb, jsonb, uuid) TO authenticated;
COMMENT ON FUNCTION public.create_trip_v2(jsonb, jsonb, uuid) IS 'Creates a trip (id = p_client_id), the caller as its organiser and, when p_date_poll is given, the "Trip dates" question with one option per date range and the dates_pending flag, in one transaction. The same call repeated makes no second trip. p_trip may carry time_zone.';

-- ---------------------------------------------------------------------------------------------------------------------
-- save_booking: the booking, its optional plan event, its optional expense (through save_expense) and the back-links, in one transaction
--   p_booking  object with any of: trip_id (create only), option_id, title, vendor, confirmation_ref, amount, currency, booking_date, cancellation_deadline, refundable, status, document_url,
--              notes, place_id. Edit: only the keys that are present are written.
--   p_event    NULL, or { id, title, event_date, ... } = make this plan event and link it (create, or an edit of a booking that has none). Same keys as a plan event.
--   p_expense  NULL, or { id, expense: {...save_expense fields...}, splits: [...] } = make this expense through save_expense and link it (booking_id is filled in here).
--   p_options  NULL, or { remove_expense: bool, remove_event: bool }  (an edit that cancels the booking): delete the linked expense / event.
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
  v_allowed constant text[] := ARRAY['trip_id', 'option_id', 'title', 'vendor', 'confirmation_ref', 'amount', 'currency', 'booking_date', 'cancellation_deadline', 'refundable', 'status', 'document_url', 'notes', 'place_id'];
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
  IF v_new.currency IS NOT NULL AND v_new.currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'The currency must be a three-letter code such as GBP.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;
  IF v_new.status NOT IN ('reserved', 'paid', 'cancelled') THEN
    RAISE EXCEPTION 'That booking status is not one we know.' USING ERRCODE = '22023', HINT = 'bad_booking';
  END IF;

  -- ---- write the booking
  IF NOT v_exists THEN
    INSERT INTO public.bookings (id, trip_id, option_id, title, vendor, confirmation_ref, booked_by, amount, currency, booking_date, cancellation_deadline, refundable, status, document_url, place_id, notes)
    VALUES (v_new.id, v_new.trip_id, v_new.option_id, v_new.title, v_new.vendor, v_new.confirmation_ref, v_uid, v_new.amount, v_new.currency, v_new.booking_date, v_new.cancellation_deadline,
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
      booking_date = v_new.booking_date, cancellation_deadline = v_new.cancellation_deadline, refundable = v_new.refundable, status = v_new.status, document_url = v_new.document_url,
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
COMMENT ON FUNCTION public.save_booking(jsonb, jsonb, jsonb, uuid, timestamptz, jsonb) IS 'Creates (p_client_id = the booking id; a repeat is a harmless replay) or edits (p_expected_updated_at = the stamp the editor loaded) a booking and, in the same transaction, makes its plan event, its expense (through save_expense) and the back-links; on a cancel it can remove the linked expense / event. Any refusal, such as a frozen trip, rolls everything back.';

-- ---------------------------------------------------------------------------------------------------------------------
-- save_question: a question and its options in one transaction (create), or a checked edit of the question and its options (edit)
--   p_section  keys: trip_id (create only), title, description, metadata, section_type, status, allow_multiple_selections, order_index, voting_method, hide_votes_until_close, vote_deadline, quorum
--   p_options  NULL, or an array of { id?, title, description, price, currency, metadata, price_type, order_index, place_id }. An id that is already an option of THIS question is updated
--              (only the keys present); any other id is a new option with that id. Options are never deleted here.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_question(p_section jsonb, p_options jsonb, p_client_id uuid, p_expected_updated_at timestamptz DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_allowed constant text[] := ARRAY['trip_id', 'title', 'description', 'metadata', 'section_type', 'status', 'allow_multiple_selections', 'order_index', 'voting_method', 'hide_votes_until_close', 'vote_deadline', 'quorum'];
  v_opt_allowed constant text[] := ARRAY['id', 'title', 'description', 'price', 'currency', 'metadata', 'price_type', 'order_index', 'place_id'];
  v_unknown text;
  v_old public.planning_sections%ROWTYPE;
  v_new public.planning_sections%ROWTYPE;
  v_exists boolean;
  v_trip uuid;
  v_item jsonb;
  v_o public.options%ROWTYPE;
  v_oid uuid;
  v_i integer := 0;
  v_ids uuid[] := ARRAY[]::uuid[];
  v_n integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to save a question.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_client_id IS NULL THEN
    RAISE EXCEPTION 'This question has no id. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;
  IF p_section IS NULL OR jsonb_typeof(p_section) <> 'object' THEN
    RAISE EXCEPTION 'That question could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;
  IF jsonb_typeof(p_options) = 'null' THEN p_options := NULL; END IF;
  IF p_options IS NOT NULL AND (jsonb_typeof(p_options) <> 'array' OR jsonb_array_length(p_options) > 100) THEN
    RAISE EXCEPTION 'The options could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_section) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That question has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;
  IF p_options IS NOT NULL THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_options) LOOP
      IF jsonb_typeof(v_item) <> 'object' THEN
        RAISE EXCEPTION 'The options could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
      END IF;
      SELECT k INTO v_unknown FROM jsonb_object_keys(v_item) AS k WHERE k <> ALL (v_opt_allowed) LIMIT 1;
      IF v_unknown IS NOT NULL THEN
        RAISE EXCEPTION 'An option has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_question';
      END IF;
    END LOOP;
  END IF;

  SELECT * INTO v_old FROM public.planning_sections s WHERE s.id = p_client_id;
  v_exists := FOUND;

  IF v_exists AND p_expected_updated_at IS NULL THEN
    -- a repeat of a create: the same organiser, the same trip
    IF public._can_manage_trip(v_old.trip_id, v_uid) AND (NOT (p_section ? 'trip_id') OR (p_section ->> 'trip_id') = v_old.trip_id::text) THEN
      RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at,
                                'option_ids', coalesce((SELECT jsonb_agg(o.id ORDER BY o.order_index, o.created_at, o.id) FROM public.options o WHERE o.section_id = v_old.id), '[]'::jsonb));
    END IF;
    RAISE EXCEPTION 'That question already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  IF v_exists THEN
    SELECT * INTO v_old FROM public.planning_sections s WHERE s.id = p_client_id FOR UPDATE;
    v_trip := v_old.trip_id;
    IF p_section ? 'trip_id' AND (p_section ->> 'trip_id') IS DISTINCT FROM v_trip::text THEN
      RAISE EXCEPTION 'A question cannot be moved to another trip.' USING ERRCODE = '22023', HINT = 'bad_question';
    END IF;
    IF NOT public._can_manage_trip(v_trip, v_uid) THEN
      RAISE EXCEPTION 'Only an organiser can change a question.' USING ERRCODE = '42501', HINT = 'not_organizer';
    END IF;
    IF v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Someone else changed this question while you were editing it. Reload it and make your change again.' USING ERRCODE = 'P0001', HINT = 'stale';
    END IF;
    BEGIN
      v_new := jsonb_populate_record(v_old, p_section - 'trip_id');
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that question could not be read (a date, a number or a choice). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
    END;
    v_new.id := v_old.id; v_new.trip_id := v_old.trip_id;
  ELSE
    BEGIN
      v_trip := (p_section ->> 'trip_id')::uuid;
      v_new := jsonb_populate_record(NULL::public.planning_sections, p_section);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Something in that question could not be read (a date, a number or a choice). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
    END;
    IF v_trip IS NULL OR NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_trip) THEN
      RAISE EXCEPTION 'That question is not linked to a trip. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
    END IF;
    IF NOT public._can_manage_trip(v_trip, v_uid) THEN
      RAISE EXCEPTION 'Only an organiser can add a question.' USING ERRCODE = '42501', HINT = 'not_organizer';
    END IF;
    IF v_new.section_type IS NULL THEN
      RAISE EXCEPTION 'A question needs a kind.' USING ERRCODE = '22023', HINT = 'bad_question';
    END IF;
    v_new.id := p_client_id; v_new.trip_id := v_trip;
  END IF;

  v_new.title := btrim(v_new.title);
  IF v_new.title IS NULL OR v_new.title = '' OR char_length(v_new.title) > 300 THEN
    RAISE EXCEPTION 'Give the question a title, in 300 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;
  IF v_new.quorum IS NOT NULL AND v_new.quorum < 1 THEN
    RAISE EXCEPTION 'The number of answers needed must be at least 1.' USING ERRCODE = '22023', HINT = 'bad_question';
  END IF;

  IF NOT v_exists THEN
    INSERT INTO public.planning_sections (id, trip_id, section_type, title, description, status, order_index, allow_multiple_selections, vote_deadline, quorum, voting_method, hide_votes_until_close, metadata)
    VALUES (v_new.id, v_new.trip_id, v_new.section_type, v_new.title, v_new.description, coalesce(v_new.status, 'not_started'::public.section_status), coalesce(v_new.order_index, 0),
            coalesce(v_new.allow_multiple_selections, false), v_new.vote_deadline, v_new.quorum, coalesce(v_new.voting_method, 'single'), coalesce(v_new.hide_votes_until_close, true), v_new.metadata)
    ON CONFLICT (id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n = 0 THEN
      IF EXISTS (SELECT 1 FROM public.planning_sections s WHERE s.id = p_client_id AND s.trip_id = v_trip) AND public._can_manage_trip(v_trip, v_uid) THEN
        SELECT * INTO v_old FROM public.planning_sections s WHERE s.id = p_client_id;
        RETURN jsonb_build_object('id', v_old.id, 'created', false, 'replayed', true, 'updated_at', v_old.updated_at,
                                  'option_ids', coalesce((SELECT jsonb_agg(o.id ORDER BY o.order_index, o.created_at, o.id) FROM public.options o WHERE o.section_id = v_old.id), '[]'::jsonb));
      END IF;
      RAISE EXCEPTION 'That question already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
    END IF;
  ELSE
    UPDATE public.planning_sections s SET
      title = v_new.title, description = v_new.description, status = v_new.status, order_index = v_new.order_index, allow_multiple_selections = v_new.allow_multiple_selections,
      vote_deadline = v_new.vote_deadline, quorum = v_new.quorum, voting_method = v_new.voting_method, hide_votes_until_close = v_new.hide_votes_until_close, metadata = v_new.metadata,
      updated_at = now()
    WHERE s.id = v_old.id;
  END IF;

  IF p_options IS NOT NULL THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_options) LOOP
      v_oid := coalesce((v_item ->> 'id')::uuid, gen_random_uuid());
      SELECT * INTO v_o FROM public.options o WHERE o.id = v_oid;
      IF FOUND THEN
        IF v_o.section_id <> v_new.id THEN
          RAISE EXCEPTION 'An option belongs to another question. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
        END IF;
        BEGIN
          v_o := jsonb_populate_record(v_o, v_item - 'id');
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Something in an option could not be read (a price or a choice). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
        END;
        IF btrim(coalesce(v_o.title, '')) = '' THEN
          RAISE EXCEPTION 'Every option needs a title.' USING ERRCODE = '22023', HINT = 'bad_question';
        END IF;
        UPDATE public.options o SET title = btrim(v_o.title), description = v_o.description, price = v_o.price, currency = v_o.currency, metadata = v_o.metadata, price_type = v_o.price_type,
                                    order_index = v_o.order_index, place_id = v_o.place_id, updated_at = now()
         WHERE o.id = v_oid;
      ELSE
        BEGIN
          v_o := jsonb_populate_record(NULL::public.options, v_item - 'id');
        EXCEPTION WHEN OTHERS THEN
          RAISE EXCEPTION 'Something in an option could not be read (a price or a choice). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_question';
        END;
        IF btrim(coalesce(v_o.title, '')) = '' THEN
          RAISE EXCEPTION 'Every option needs a title.' USING ERRCODE = '22023', HINT = 'bad_question';
        END IF;
        INSERT INTO public.options (id, section_id, title, description, price, currency, metadata, price_type, order_index, place_id)
        VALUES (v_oid, v_new.id, btrim(v_o.title), v_o.description, v_o.price, v_o.currency, v_o.metadata, coalesce(v_o.price_type, 'per_person_fixed'::public.price_type), coalesce(v_o.order_index, v_i), v_o.place_id);
      END IF;
      v_ids := v_ids || v_oid;
      v_i := v_i + 1;
    END LOOP;
  END IF;

  SELECT s.updated_at INTO v_new.updated_at FROM public.planning_sections s WHERE s.id = v_new.id;
  RETURN jsonb_build_object('id', v_new.id, 'created', NOT v_exists, 'replayed', false, 'updated_at', v_new.updated_at, 'option_ids', to_jsonb(v_ids));
END
$$;
REVOKE ALL ON FUNCTION public.save_question(jsonb, jsonb, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_question(jsonb, jsonb, uuid, timestamptz) TO authenticated;
COMMENT ON FUNCTION public.save_question(jsonb, jsonb, uuid, timestamptz) IS 'Creates (p_client_id = the question id; a repeat is a harmless replay) or edits (p_expected_updated_at = the stamp the editor loaded) a question for an organiser, with its options (given ids are updated or created; none are deleted), in one transaction. Only the keys present are written, so an unchanged deadline is never sent back.';

-- ---------------------------------------------------------------------------------------------------------------------
-- put_on_plan: "Put it on the plan" for an option, once. A second call (a double tap, or a second organiser) gets the plan item that already exists.
--   p_event  { title, event_date, start_time, all_day, description, category, location, place_id, ... }; source_option_id is set here.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.put_on_plan(p_option_id uuid, p_event jsonb, p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_event_allowed constant text[] := ARRAY['title', 'event_date', 'start_time', 'end_time', 'all_day', 'description', 'category', 'location', 'participant_ids', 'metadata', 'sort_order', 'place_id'];
  v_unknown text;
  v_trip uuid;
  v_ev public.trip_timeline_events%ROWTYPE;
  v_existing uuid;
  v_n integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to change the plan.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF p_option_id IS NULL OR p_client_id IS NULL OR p_event IS NULL OR jsonb_typeof(p_event) <> 'object' THEN
    RAISE EXCEPTION 'That plan entry could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  SELECT k INTO v_unknown FROM jsonb_object_keys(p_event) AS k WHERE k <> ALL (v_event_allowed) LIMIT 1;
  IF v_unknown IS NOT NULL THEN
    RAISE EXCEPTION 'That plan entry has a field this version cannot save (%). Reload the page and try again.', v_unknown USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  SELECT s.trip_id INTO v_trip FROM public.options o JOIN public.planning_sections s ON s.id = o.section_id WHERE o.id = p_option_id;
  IF v_trip IS NULL THEN
    RAISE EXCEPTION 'That option is already gone. Reload the page.' USING ERRCODE = '22023', HINT = 'no_option';
  END IF;
  IF NOT public._can_manage_trip(v_trip, v_uid) THEN
    RAISE EXCEPTION 'Only an organiser can change the plan.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;

  -- serialise two people putting the same option on the plan
  PERFORM pg_advisory_xact_lock(hashtextextended('put_on_plan:' || p_option_id::text, 0));
  SELECT t.id INTO v_existing FROM public.trip_timeline_events t WHERE t.trip_id = v_trip AND t.source_option_id = p_option_id ORDER BY t.created_at, t.id LIMIT 1;
  IF v_existing IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_existing, 'created', false, 'replayed', true);
  END IF;
  IF EXISTS (SELECT 1 FROM public.trip_timeline_events t WHERE t.id = p_client_id) THEN
    RAISE EXCEPTION 'That plan entry already exists. Reload the page to see it.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;

  BEGIN
    v_ev := jsonb_populate_record(NULL::public.trip_timeline_events, p_event);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Something in that plan entry could not be read (a date or a time). Check it and try again.' USING ERRCODE = '22023', HINT = 'bad_event';
  END;
  IF v_ev.event_date IS NULL OR v_ev.title IS NULL OR btrim(v_ev.title) = '' THEN
    RAISE EXCEPTION 'A plan entry needs a title and a day.' USING ERRCODE = '22023', HINT = 'bad_event';
  END IF;
  INSERT INTO public.trip_timeline_events (id, trip_id, event_date, start_time, end_time, all_day, title, description, category, location, participant_ids, metadata, sort_order, source_option_id, created_by, place_id)
  VALUES (p_client_id, v_trip, v_ev.event_date, v_ev.start_time, v_ev.end_time, coalesce(v_ev.all_day, v_ev.start_time IS NULL), btrim(v_ev.title), v_ev.description,
          coalesce(v_ev.category, 'other'::public.timeline_event_category), v_ev.location, v_ev.participant_ids, coalesce(v_ev.metadata, '{}'::jsonb), coalesce(v_ev.sort_order, 0), p_option_id, v_uid, v_ev.place_id)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN jsonb_build_object('id', p_client_id, 'created', v_n = 1, 'replayed', v_n = 0);
END
$$;
REVOKE ALL ON FUNCTION public.put_on_plan(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.put_on_plan(uuid, jsonb, uuid) TO authenticated;
COMMENT ON FUNCTION public.put_on_plan(uuid, jsonb, uuid) IS 'Puts an option on the plan as a plan entry linked by source_option_id. If the option is already on the plan the existing entry is returned and nothing is written, so a double tap or a second organiser cannot make two.';

-- ---------------------------------------------------------------------------------------------------------------------
-- updated_at is the version the editors compare ("someone else saved in between"), so it must change on EVERY update. now() is the time the transaction began: two
-- writes can carry the same value (the same clock tick), and a transaction that began earlier can write an OLDER one. This makes it strictly increase per row.
-- The trigger name sorts after set_updated_at, so it has the last word.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._bump_row_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.updated_at IS NOT NULL THEN
    NEW.updated_at := greatest(coalesce(NEW.updated_at, now()), OLD.updated_at + interval '1 microsecond');
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public._bump_row_version() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_row_version ON public.expenses;
CREATE TRIGGER zz_row_version BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public._bump_row_version();
DROP TRIGGER IF EXISTS zz_row_version ON public.bookings;
CREATE TRIGGER zz_row_version BEFORE UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public._bump_row_version();
DROP TRIGGER IF EXISTS zz_row_version ON public.planning_sections;
CREATE TRIGGER zz_row_version BEFORE UPDATE ON public.planning_sections FOR EACH ROW EXECUTE FUNCTION public._bump_row_version();

NOTIFY pgrst, 'reload schema';
