-- BOOKING DELETE REHEARSAL (generated from supabase/rehearsal/rehearsal_booking_delete.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261230100000_booking_delete_for_managers.sql, makes four people and a trip inside the transaction, tries to delete bookings as each of them and as
-- an existing site admin, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261230100000_booking_delete_for_managers.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Whoever can edit a booking can delete it.
--
-- WHAT WAS WRONG
--   The delete rule on bookings named active organisers only. A site admin edits any booking (save_booking), and the person who made the trip books and changes one
--   (mark_booked) and is offered Organiser tools, so both could make a booking by mistake and not remove it.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   The same three may now delete: an active organiser, a site admin, the person who made the trip. Nobody else. Adding and editing are as before.
--   An archived trip still refuses (guard_archived_trip), a linked expense stays (its link clears) and an attached file goes on the clean-up queue, as before.
--
-- OLD SCREENS: nothing changes (none of them deletes a booking). DEPENDS ON: 20261222090000 (_can_manage_trip), and on neither lockdown. RE-RUNNABLE.
-- ROLLBACK: supabase/rehearsal/20261230100000_booking_delete_for_managers_rollback.sql.

DO $$
BEGIN
  IF to_regclass('public.bookings') IS NULL OR to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'booking delete: bookings or _can_manage_trip is not here, so this is not the expected database';
  END IF;
END
$$;

DROP POLICY IF EXISTS "Organizers can delete bookings" ON public.bookings;
DROP POLICY IF EXISTS "Trip managers can delete bookings" ON public.bookings;
CREATE POLICY "Trip managers can delete bookings" ON public.bookings FOR DELETE TO authenticated
  USING (public._can_manage_trip(bookings.trip_id, auth.uid())
         OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = bookings.trip_id AND t.created_by = auth.uid()));
-- ===== END MIGRATION =====

-- deletes one booking as a person, as a client does; returns the number of rows removed (or -1 when refused with an error)
CREATE FUNCTION pg_temp.rh_delete(p_uid uuid, p_role text, p_booking uuid) RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_n integer := -1;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN json_build_object('role', p_role)::text ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    DELETE FROM public.bookings WHERE id = p_booking;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    v_n := -1;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v_n;
END
$f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid(); m uuid := gen_random_uuid(); c uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  a uuid;
  v_trip uuid := gen_random_uuid();
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid(); b3 uuid := gen_random_uuid();
  v_file text;
  p uuid; v_n integer;
BEGIN
  FOREACH p IN ARRAY ARRAY[o, m, c, x] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, 'rehearsal-' || p::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;
  INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal trip', 'Nowhere', c, current_date + 30, current_date + 33);
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, o, 'organizer'), (v_trip, m, 'participant'), (v_trip, c, 'participant')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role, active = true;
  v_file := c::text || '/bookings/' || gen_random_uuid()::text || '.pdf';
  INSERT INTO public.bookings (id, trip_id, title, booked_by, document_url) VALUES (b1, v_trip, 'One', c, v_file), (b2, v_trip, 'Two', o, NULL), (b3, v_trip, 'Three', o, NULL);

  INSERT INTO _rehearsal VALUES ('member.cannot_delete', pg_temp.rh_delete(m, 'authenticated', b1) = 0, NULL);
  INSERT INTO _rehearsal VALUES ('outsider.cannot_delete', pg_temp.rh_delete(x, 'authenticated', b1) = 0, NULL);
  INSERT INTO _rehearsal VALUES ('signed_out.cannot_delete', pg_temp.rh_delete(NULL, 'anon', b1) <= 0, NULL);
  SELECT count(*) INTO v_n FROM public.bookings WHERE trip_id = v_trip;
  INSERT INTO _rehearsal VALUES ('refusals.removed_nothing', v_n = 3, v_n::text);
  INSERT INTO _rehearsal VALUES ('creator_not_organiser.can_delete', pg_temp.rh_delete(c, 'authenticated', b1) = 1, NULL);
  INSERT INTO _rehearsal VALUES ('deleted_file.is_queued', EXISTS (SELECT 1 FROM public.storage_cleanup_queue q WHERE q.path = v_file AND q.done_at IS NULL), NULL);
  INSERT INTO _rehearsal VALUES ('organiser.can_delete', pg_temp.rh_delete(o, 'authenticated', b2) = 1, NULL);
  SELECT u.id INTO a FROM public.users u WHERE u.role::text = 'admin' ORDER BY u.id LIMIT 1;
  INSERT INTO _rehearsal VALUES ('site_admin_off_the_trip.can_delete', a IS NOT NULL AND pg_temp.rh_delete(a, 'authenticated', b3) = 1, CASE WHEN a IS NULL THEN 'no site admin found' END);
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
