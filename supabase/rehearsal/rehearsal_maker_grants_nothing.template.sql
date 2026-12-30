-- MAKER GRANTS NOTHING REHEARSAL (generated from supabase/rehearsal/rehearsal_maker_grants_nothing.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230090000_making_a_trip_grants_nothing.sql, makes three people and a trip inside the transaction, has the trip's maker step down and then taken off, tries reads and writes,
-- then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230090000_making_a_trip_grants_nothing.sql) =====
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
  EXCEPTION WHEN OTHERS THEN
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
  o uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  v_trip uuid := gen_random_uuid(); v_sec uuid := gen_random_uuid(); v_opt uuid := gen_random_uuid();
  p uuid; r text;
BEGIN
  FOREACH p IN ARRAY ARRAY[o, c] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal trip', 'Nowhere', c, current_date + 30, current_date + 33);
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, o, 'organizer'), (v_trip, c, 'participant')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  INSERT INTO public.planning_sections (id, trip_id, section_type, title) VALUES (v_sec, v_trip, 'activities', 'Where');
  INSERT INTO public.options (id, section_id, title) VALUES (v_opt, v_sec, 'There');

  r := pg_temp.rh_as(c, format('SELECT 1 FROM public.trips WHERE id = %L', v_trip));
  INSERT INTO _rehearsal VALUES ('stepped_down.still_reads', r = 'ok 1', r);
  r := pg_temp.rh_as(c, format('UPDATE public.trips SET name = %L WHERE id = %L', 'By the maker', v_trip));
  INSERT INTO _rehearsal VALUES ('stepped_down.changes_no_trip', r = 'ok 0', r);
  r := pg_temp.rh_as(c, format('SELECT public.mark_booked(%L, NULL)', v_opt));
  INSERT INTO _rehearsal VALUES ('stepped_down.marks_nothing_booked', r LIKE 'refused Only trip organizers%', r);
  r := pg_temp.rh_as(c, format('SELECT public.delete_question(%L)', v_sec));
  INSERT INTO _rehearsal VALUES ('stepped_down.deletes_no_question', r LIKE 'refused Only trip organizers%', r);
  UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = c;
  r := pg_temp.rh_as(c, format('SELECT 1 FROM public.trips WHERE id = %L', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.reads_no_trip', r = 'ok 0', r);
  r := pg_temp.rh_as(c, format('SELECT public.unfreeze_settlements(%L)', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.unfreezes_nothing', r LIKE 'refused Only trip organizers and admins%', r);
  r := pg_temp.rh_as(c, format('SELECT public.reset_trip_confirmations(%L)', v_trip));
  INSERT INTO _rehearsal VALUES ('taken_off.resets_no_reply', r LIKE 'refused Only trip organizers%', r);
  r := pg_temp.rh_as(o, format('UPDATE public.trips SET name = %L WHERE id = %L', 'By the organiser', v_trip));
  INSERT INTO _rehearsal VALUES ('organiser.changes_the_trip', r = 'ok 1', r);
  r := pg_temp.rh_as(o, format('SELECT public.mark_booked(%L, NULL)', v_opt));
  INSERT INTO _rehearsal VALUES ('organiser.marks_booked', r = 'ok 1', r);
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
