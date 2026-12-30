-- BOOKING WRITE REHEARSAL (generated from supabase/rehearsal/rehearsal_booking_write.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230100100_booking_write_for_trip_maker.sql, makes four people and a trip inside the transaction, adds and changes bookings as each of them,
-- then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call. Needs 20261230100000 applied.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230100100_booking_write_for_trip_maker.sql) =====
@@MIGRATION@@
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
