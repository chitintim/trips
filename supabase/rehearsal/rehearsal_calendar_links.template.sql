-- CALENDAR LINKS REHEARSAL (generated from supabase/rehearsal/rehearsal_calendar_links.template.sql + the migration by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223100000_calendar_links.sql, makes two temporary people and one temporary trip, makes a link as a signed-in person, reads the feed as the service role does,
-- switches the link off, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". Nobody is emailed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223100000_calendar_links.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_a uuid := gen_random_uuid(); v_b uuid := gen_random_uuid(); v_trip uuid := gen_random_uuid();
  v_link jsonb; v_feed jsonb; v_hash text;
BEGIN
  BEGIN
    -- the sign-up trigger makes the public.users row (email is NOT NULL there, so it is never inserted by hand on a real database)
    IF to_regclass('auth.users') IS NOT NULL THEN
      INSERT INTO auth.users (id, email) VALUES (v_a, 'rehearsal-cal-a@invalid.example'), (v_b, 'rehearsal-cal-b@invalid.example');
    ELSE
      INSERT INTO public.users (id, full_name) VALUES (v_a, 'Rehearsal A'), (v_b, 'Rehearsal B');
    END IF;
    UPDATE public.users SET full_name = 'Rehearsal' WHERE id IN (v_a, v_b);
    INSERT INTO public.trips (id, name, location, created_by, start_date, end_date) VALUES (v_trip, 'Rehearsal calendar', 'Nowhere', v_a, current_date + 10, current_date + 12);
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_a, 'organizer') ON CONFLICT DO NOTHING;
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_b, 'participant') ON CONFLICT DO NOTHING;
    INSERT INTO public.trip_timeline_events (trip_id, event_date, start_time, title, participant_ids, metadata, created_by) VALUES
      (v_trip, current_date + 10, '10:00', 'Everyone', NULL, '{"cost": 4200}', v_a),
      (v_trip, current_date + 10, '11:00', 'Someone else', ARRAY[v_b], '{}', v_a);
    INSERT INTO public.trip_actions (trip_id, title, created_by, assigned_to, due_date) VALUES (v_trip, 'Mine', v_a, v_a, current_date + 5);

    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
    v_link := public.calendar_link_create(v_trip);
    INSERT INTO _rehearsal VALUES ('create', length(v_link ->> 'token') = 64, 'a 64 character secret; only its fingerprint is stored');
    v_hash := encode(sha256(convert_to(v_link ->> 'token', 'UTF8')), 'hex');
    INSERT INTO _rehearsal VALUES ('stored.hashed', EXISTS (SELECT 1 FROM public.calendar_feed_links WHERE token_hash = v_hash) AND NOT EXISTS (SELECT 1 FROM public.calendar_feed_links WHERE token_hash = v_link ->> 'token'), 'fingerprint stored, secret not');
    v_feed := public.calendar_feed(v_hash);
    INSERT INTO _rehearsal VALUES ('feed.entries', (SELECT string_agg(e ->> 'title', ',') FROM jsonb_array_elements(v_feed -> 'trips' -> 0 -> 'events') e) = 'Everyone', 'only what this person sees');
    INSERT INTO _rehearsal VALUES ('feed.todo', jsonb_array_length(v_feed -> 'trips' -> 0 -> 'todos') = 1, 'own to-do');
    INSERT INTO _rehearsal VALUES ('feed.no_cost', jsonb_array_length(v_feed -> 'trips' -> 0 -> 'events') > 0 AND NOT jsonb_path_exists(v_feed, '$.**.cost') AND NOT jsonb_path_exists(v_feed, '$.** ? (@ == 4200 || @ == "4200")'), 'no cost key, and no value that is the cost');
    INSERT INTO _rehearsal VALUES ('list', jsonb_array_length(public.calendar_links_list()) = 1, 'one link listed');
    INSERT INTO _rehearsal VALUES ('revoke', public.calendar_link_revoke((v_link ->> 'id')::uuid) AND public.calendar_feed(v_hash) IS NULL, 'switched off means nothing');
    INSERT INTO _rehearsal VALUES ('grants', NOT has_function_privilege('anon', 'public.calendar_link_create(uuid)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.calendar_links_list()', 'EXECUTE')
      AND NOT has_function_privilege('authenticated', 'public.calendar_feed(text)', 'EXECUTE') AND has_function_privilege('service_role', 'public.calendar_feed(text)', 'EXECUTE')
      AND NOT has_table_privilege('authenticated', 'public.calendar_feed_links', 'SELECT'), 'nobody signed out; the feed read is the service role only; no table access');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO _rehearsal VALUES ('error', false, SQLSTATE || ' ' || left(SQLERRM, 200));
  END;
END
$rh$;

DO $rh$
DECLARE v_fail int; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE NOT coalesce(ok, false)) + CASE WHEN count(*) >= 8 THEN 0 ELSE 1 END, json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail))::text INTO v_fail, v_json FROM _rehearsal;
  RAISE EXCEPTION '%', 'REHEARSAL ' || CASE WHEN v_fail = 0 THEN 'PASS' ELSE 'FAIL' END || ' [' || v_json || ']';
END
$rh$;
ROLLBACK;
