-- BOOKING WRITE REHEARSAL (generated from supabase/rehearsal/rehearsal_booking_write.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230100100_booking_write_for_trip_maker.sql, makes four people and a trip inside the transaction, adds and changes bookings as each of them,
-- then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call. Needs 20261230100000 applied.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230100100_booking_write_for_trip_maker.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The person who made a trip can add and change its bookings, as they can already delete and "Mark booked" them.
--
-- WHAT WAS WRONG
--   The screens offer the booking form to the trip's maker. Where the maker was no longer an organiser (somebody made them a participant), Save refused: save_booking and the row
--   rules named organisers and site admins only.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   Add, change and delete: an active organiser, a site admin, or the person who made the trip WHILE STILL ON IT. That last part is the rule questions and options already follow
--   (_can_edit_plan, 20261223140000): stepping down keeps it, being taken off the trip (or leaving) ends it, so the delete rule of 20261230100000 is narrowed by that much.
--   Removing the expense or plan entry linked to a booking stays with organisers and site admins.
--
-- OLD SCREENS: nothing to reload; they are refused less often. DEPENDS ON: 20261222120000 (save_booking), 20261223140000 (_can_edit_plan), 20261230100000 (the delete rule it
-- replaces), and on neither lockdown. RE-RUNNABLE. Running 20261222120000 again afterwards would put the older save_booking back: run this file again after it.
-- ROLLBACK: supabase/rehearsal/20261230100100_booking_write_for_trip_maker_rollback.sql.

DO $$
BEGIN
  IF to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NULL OR to_regprocedure('public._can_edit_plan(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'booking write: _can_manage_trip or _can_edit_plan is not here, so this is not the expected database';
  END IF;
  -- only the save_booking this file was written against (20261222120000), or its own
  IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.save_booking(jsonb,jsonb,jsonb,uuid,timestamptz,jsonb)')
        AND md5(replace(p.prosrc, E'\r', '')) IN ('0f955e9a835c4236a2139d5ca82fe5cf', '722dd50665ca581e341ea3ed5e4c3857')) THEN
    RAISE EXCEPTION 'booking write: save_booking is not the version this file replaces; inspect it before applying';
  END IF;
END
$$;

-- May this person add, change and delete this trip's bookings? An active organiser or a site admin, or the trip's maker unless taken off the trip.
CREATE OR REPLACE FUNCTION public._can_manage_booking(p_trip_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p_uid IS NOT NULL AND (public._can_manage_trip(p_trip_id, p_uid) OR public._can_edit_plan(p_trip_id, p_uid))
$$;
REVOKE ALL ON FUNCTION public._can_manage_booking(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_manage_booking(uuid, uuid) TO authenticated, service_role;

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
    IF v_old.booked_by = v_uid AND (NOT (p_booking ? 'trip_id') OR (p_booking ->> 'trip_id') = v_old.trip_id::text) AND public._can_manage_booking(v_old.trip_id, v_uid) THEN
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
    IF NOT public._can_manage_booking(v_trip, v_uid) THEN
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
    IF NOT public._can_manage_booking(v_trip, v_uid) THEN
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

  -- the trip's maker who is no longer an organiser books, but the linked expense and plan entry stay an organiser's (or site admin's) to remove
  IF (v_remove_exp OR v_remove_ev) AND NOT public._can_manage_trip(v_trip, v_uid) THEN
    RAISE EXCEPTION 'Only an organiser can remove the expense or the plan entry linked to a booking.' USING ERRCODE = '42501', HINT = 'not_organizer';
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

DROP POLICY IF EXISTS "Organizers can create bookings" ON public.bookings;
DROP POLICY IF EXISTS "Trip managers can create bookings" ON public.bookings;
CREATE POLICY "Trip managers can create bookings" ON public.bookings FOR INSERT TO authenticated
  WITH CHECK (public._can_manage_booking(bookings.trip_id, auth.uid()));
DROP POLICY IF EXISTS "Organizers can update bookings" ON public.bookings;
DROP POLICY IF EXISTS "Trip managers can update bookings" ON public.bookings;
CREATE POLICY "Trip managers can update bookings" ON public.bookings FOR UPDATE TO authenticated
  USING (public._can_manage_booking(bookings.trip_id, auth.uid()))
  WITH CHECK (public._can_manage_booking(bookings.trip_id, auth.uid()));
DROP POLICY IF EXISTS "Organizers can delete bookings" ON public.bookings;
DROP POLICY IF EXISTS "Trip managers can delete bookings" ON public.bookings;
CREATE POLICY "Trip managers can delete bookings" ON public.bookings FOR DELETE TO authenticated
  USING (public._can_manage_booking(bookings.trip_id, auth.uid()));

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

-- runs one statement as a person, as a client does; 'ok <rows>' or 'refused <why>'
CREATE FUNCTION pg_temp.rh_as(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer; v_out text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  BEGIN
    SET LOCAL ROLE authenticated;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_out := 'ok ' || v_n;
  EXCEPTION WHEN insufficient_privilege THEN
    v_out := 'refused ' || SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_out;
END
$f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid(); m uuid := gen_random_uuid(); c uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  v_trip uuid := gen_random_uuid();
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  p uuid; r text; v_at timestamptz;
BEGIN
  FOREACH p IN ARRAY ARRAY[o, m, c, x] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal trip', 'Nowhere', c, current_date + 30, current_date + 33);
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, o, 'organizer'), (v_trip, m, 'participant'), (v_trip, c, 'participant')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;

  r := pg_temp.rh_as(c, format('SELECT public.save_booking(%L::jsonb, NULL, NULL, %L::uuid)', json_build_object('trip_id', v_trip, 'title', 'One')::text, b1));
  INSERT INTO _rehearsal VALUES ('maker_not_organiser.adds_with_the_form', r = 'ok 1', r);
  SELECT updated_at INTO v_at FROM public.bookings WHERE id = b1;
  r := pg_temp.rh_as(c, format('SELECT public.save_booking(%L::jsonb, NULL, NULL, %L::uuid, %L::timestamptz)', '{"title":"Changed"}', b1, v_at));
  INSERT INTO _rehearsal VALUES ('maker_not_organiser.changes_with_the_form', r = 'ok 1' AND EXISTS (SELECT 1 FROM public.bookings WHERE id = b1 AND title = 'Changed'), r);
  SELECT updated_at INTO v_at FROM public.bookings WHERE id = b1;
  r := pg_temp.rh_as(c, format('SELECT public.save_booking(%L::jsonb, NULL, NULL, %L::uuid, %L::timestamptz, %L::jsonb)', '{"status":"cancelled"}', b1, v_at, '{"remove_event":true}'));
  INSERT INTO _rehearsal VALUES ('maker_not_organiser.removes_nothing_linked', r LIKE 'refused Only an organiser can remove%', r);
  r := pg_temp.rh_as(c, format('INSERT INTO public.bookings (id, trip_id, title, booked_by) VALUES (%L, %L, %L, %L)', b2, v_trip, 'Two', c));
  INSERT INTO _rehearsal VALUES ('maker_not_organiser.adds_a_row', r = 'ok 1', r);
  r := pg_temp.rh_as(o, format('UPDATE public.bookings SET title = %L WHERE id = %L', 'By organiser', b2));
  INSERT INTO _rehearsal VALUES ('organiser.changes_a_row', r = 'ok 1', r);
  r := pg_temp.rh_as(m, format('UPDATE public.bookings SET title = %L WHERE id = %L', 'By member', b2));
  INSERT INTO _rehearsal VALUES ('member.changes_nothing', r = 'ok 0', r);
  r := pg_temp.rh_as(m, format('SELECT public.save_booking(%L::jsonb, NULL, NULL, %L::uuid)', json_build_object('trip_id', v_trip, 'title', 'No')::text, gen_random_uuid()));
  INSERT INTO _rehearsal VALUES ('member.adds_nothing', r LIKE 'refused %', r);
  r := pg_temp.rh_as(x, format('INSERT INTO public.bookings (id, trip_id, title, booked_by) VALUES (%L, %L, %L, %L)', gen_random_uuid(), v_trip, 'No', x));
  INSERT INTO _rehearsal VALUES ('outsider.adds_nothing', r LIKE 'refused %', r);

  UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = c;
  r := pg_temp.rh_as(c, format('UPDATE public.bookings SET title = %L WHERE id = %L', 'After leaving', b2));
  INSERT INTO _rehearsal VALUES ('maker_taken_off.changes_nothing', r = 'ok 0', r);
  r := pg_temp.rh_as(c, format('DELETE FROM public.bookings WHERE id = %L', b2));
  INSERT INTO _rehearsal VALUES ('maker_taken_off.deletes_nothing', r = 'ok 0', r);
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail)) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all > 0 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
