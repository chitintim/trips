-- LAST-STEP (users column lockdown) REHEARSAL (generated from supabase/rehearsal/rehearsal_users_lockdown.template.sql + the migration by scripts/build-rehearsal-users-lockdown.mjs; do not
-- edit this file by hand). ONE batch that applies 20261224190000_last_step_users_column_lockdown.sql, then as existing people (never named or printed) checks what a signed-in person can
-- still read and write, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No address or detail is printed; nothing is sent.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL users_lockdown.owner_said_yes = 'on';   -- the rehearsal only: it rolls back

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
CREATE TEMP TABLE _rh_ctx (k text PRIMARY KEY, v text);
CREATE FUNCTION pg_temp.rh_rec(p_step text, p_ok boolean, p_detail text) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO _rehearsal VALUES (p_step, coalesce(p_ok, false), left(p_detail, 400))
$f$;
CREATE FUNCTION pg_temp.rh_ctx(p_k text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT v FROM _rh_ctx WHERE k = p_k
$f$;
-- run ONE statement as a signed-in person (p_uid, role authenticated) or as anon (p_uid NULL, p_role anon); a select returns its single jsonb column, anything else just runs.
-- Never raises: {"ok":true,"r":<result>} or {"ok":false,"code":<sqlstate>,"hint":<hint>}
CREATE FUNCTION pg_temp.rh_call(p_uid uuid, p_role text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
  v_r jsonb; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN json_build_object('role', p_role)::text ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', p_role, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF p_sql ~* '^\s*select' THEN EXECUTE p_sql INTO v_r; ELSE EXECUTE p_sql; END IF;
    RESET ROLE;
    RETURN jsonb_build_object('ok', true, 'r', v_r);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    RETURN jsonb_build_object('ok', false, 'code', SQLSTATE, 'hint', v_hint);
  END;
END
$f$;

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261224190000_last_step_users_column_lockdown.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

-- ===== the people: four EXISTING users who are on no trip. O organises; G is going; R was removed; X stays off the trip =====
DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  v_ids uuid[]; v_n integer;
BEGIN
  BEGIN
    SELECT count(*) INTO v_n FROM public.notifications;
    INSERT INTO _rh_ctx VALUES ('notif0', v_n::text);
    SELECT array_agg(x.id) INTO v_ids FROM (SELECT u.id FROM public.users u WHERE u.deleted_at IS NULL AND u.role::text <> 'admin' AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.user_id = u.id) ORDER BY u.id LIMIT 4) x;
    IF coalesce(array_length(v_ids, 1), 0) < 4 THEN
      PERFORM pg_temp.rh_rec('setup.people', false, format('need 4 existing users who are on no trip and are not site admins; found %s', coalesce(array_length(v_ids, 1), 0)));
      RETURN;
    END IF;
    UPDATE public.trips SET archived_at = NULL, confirmation_enabled = true, capacity_limit = NULL, confirmation_deadline = NULL, status = 'gathering_interest',
      start_date = current_date + 30, end_date = current_date + 33 WHERE id = v_trip;
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_ids[1], 'organizer'), (v_trip, v_ids[2], 'participant'), (v_trip, v_ids[3], 'participant');
    PERFORM pg_temp.rh_call(v_ids[1], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[1]));
    PERFORM pg_temp.rh_call(v_ids[2], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[2]));
    PERFORM pg_temp.rh_call(v_ids[3], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[3]));
    UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = v_ids[3];
    INSERT INTO _rh_ctx VALUES ('trip', v_trip::text), ('o', v_ids[1]::text), ('g', v_ids[2]::text), ('r', v_ids[3]::text), ('x', v_ids[4]::text);
    PERFORM pg_temp.rh_rec('setup.people', true, 'three people added to the test trip inside the transaction, one of them removed again');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rh_rec('setup.people', false, 'ERROR ' || SQLSTATE || ' ' || left(SQLERRM, 80));
  END;
END
$rh$;

DO $rh$
DECLARE
  v_trip uuid := pg_temp.rh_ctx('trip')::uuid; v_o uuid := pg_temp.rh_ctx('o')::uuid; v_g uuid := pg_temp.rh_ctx('g')::uuid; v_r uuid := pg_temp.rh_ctx('r')::uuid; v_x uuid := pg_temp.rh_ctx('x')::uuid;
  v_q jsonb; v_c text;
BEGIN
  IF v_o IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM pg_temp.rh_rec('1a.private_columns_closed', NOT EXISTS (SELECT 1 FROM unnest(ARRAY['email', 'payment_details', 'role', 'email_notifications_enabled', 'personal_emails_enabled', 'time_zone', 'time_zone_manual']) c
        WHERE has_column_privilege('authenticated', 'public.users', c, 'SELECT') OR has_column_privilege('anon', 'public.users', c, 'SELECT')), 'no client role selects them');
    PERFORM pg_temp.rh_rec('1b.names_open', (SELECT bool_and(has_column_privilege('authenticated', 'public.users', c, 'SELECT')) FROM unnest(ARRAY['id', 'full_name', 'first_name', 'last_name', 'avatar_url', 'avatar_data', 'deleted_at']) c), 'names and pictures');
    PERFORM pg_temp.rh_rec('1c.no_rule_reads_users', NOT EXISTS (SELECT 1 FROM pg_policies WHERE NOT (schemaname = 'public' AND tablename = 'users') AND coalesce(qual, '') || coalesce(with_check, '') ~ '\musers\M'), 'site role through the function');
    FOR v_c IN SELECT unnest(ARRAY['*', 'email', 'payment_details', 'role', 'time_zone', 'email_notifications_enabled']) LOOP
      v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(x) from (select %s from public.users where id = %L) x', v_c, v_o));
      PERFORM pg_temp.rh_rec('2a.refused.' || v_c, NOT (v_q ->> 'ok')::boolean AND v_q ->> 'code' = '42501', coalesce(v_q ->> 'code', 'it was read'));
    END LOOP;
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from (select id, full_name, first_name, avatar_url, avatar_data from public.users where id = %L) x', v_o));
    PERFORM pg_temp.rh_rec('2b.name_of_a_trip_mate', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from (select id from public.users where id = %L) x', v_r));
    PERFORM pg_temp.rh_rec('2c.removed_row_gone', v_q #>> '{r}' = '0', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.get_trip_people(%L) where user_id = %L and not on_trip', v_trip, v_r));
    PERFORM pg_temp.rh_rec('2d.removed_still_named', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_x, 'authenticated', format('select to_jsonb(count(*)) from (select id from public.users where id = %L) x', v_o));
    PERFORM pg_temp.rh_rec('2e.stranger', v_q #>> '{r}' = '0', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', 'select to_jsonb(p.id) from public.get_my_profile() p where p.email is not null');
    PERFORM pg_temp.rh_rec('3a.own_row_whole', v_q #>> '{r}' = v_g::text, coalesce(v_q ->> 'code', 'ok'));
    v_q := pg_temp.rh_call(v_o, 'authenticated', format('select to_jsonb(count(*)) from public.get_trip_emails(%L)', v_trip));
    PERFORM pg_temp.rh_rec('3b.organiser_addresses', (v_q ->> 'ok')::boolean AND (v_q #>> '{r}')::integer >= 2, coalesce(v_q ->> 'hint', v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.get_payees(ARRAY[%L]::uuid[])', v_o));
    PERFORM pg_temp.rh_rec('3c.payee', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    FOR v_c IN SELECT unnest(ARRAY[
        format('update public.users set first_name = ''Probe'' where id = %L', v_g), format('update public.users set payment_details = ''{"note":"probe"}''::jsonb where id = %L', v_g),
        format('update public.users set email_notifications_enabled = true where id = %L', v_g), format('update public.trips set name = name where id = %L', v_trip),
        format('update public.trip_participants set reminders_muted = reminders_muted where trip_id = %L', v_trip)]) LOOP
      v_q := pg_temp.rh_call(CASE WHEN v_c LIKE '%public.users%' THEN v_g ELSE v_o END, 'authenticated', v_c);
      PERFORM pg_temp.rh_rec('4a.write.' || left(v_c, 45), (v_q ->> 'ok')::boolean, coalesce(v_q ->> 'code', 'ok'));
    END LOOP;
    v_q := pg_temp.rh_call(v_g, 'authenticated', 'select public.my_dashboard()');
    PERFORM pg_temp.rh_rec('4b.dashboard', (v_q ->> 'ok')::boolean, coalesce(v_q ->> 'code', 'ok'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.trip_participants where trip_id = %L', v_trip));
    PERFORM pg_temp.rh_rec('4c.people_list', (v_q ->> 'ok')::boolean AND (v_q #>> '{r}')::integer >= 2, coalesce(v_q ->> 'code', v_q #>> '{r}'));
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rh_rec('flows', false, 'ERROR ' || SQLSTATE || ' ' || left(SQLERRM, 100));
  END;
END
$rh$;

-- ===== side effects: nothing was sent =========================================================================================================================
DO $rh$
DECLARE
  v_n integer;
BEGIN
  IF pg_temp.rh_ctx('notif0') IS NULL THEN PERFORM pg_temp.rh_rec('side_effects.no_notifications', false, 'no baseline (setup did not run)'); RETURN; END IF;
  SELECT count(*) INTO v_n FROM public.notifications;
  PERFORM pg_temp.rh_rec('side_effects.no_notifications', v_n = pg_temp.rh_ctx('notif0')::integer, format('notifications before=%s now=%s (the database never sends mail)', pg_temp.rh_ctx('notif0'), v_n));
END
$rh$;

-- ===== FINAL: report through the error message (this also rolls everything back) ===============================================================================
DO $rh$
DECLARE
  v_all boolean; v_json text; v_failed integer; v_total integer;
BEGIN
  SELECT coalesce(bool_and(ok), false), count(*) FILTER (WHERE NOT ok), count(*) INTO v_all, v_failed, v_total FROM _rehearsal;
  SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, 160)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal;
  IF length(v_json) > 6000 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, CASE WHEN ok THEN 0 ELSE 90 END)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal;
  END IF;
  IF length(v_json) > 6000 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, 90)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal WHERE NOT ok;
    v_json := left(v_json, 5800) || ' (only failing steps shown)';
  END IF;
  RAISE EXCEPTION '%', 'REHEARSAL ' || CASE WHEN v_all THEN 'PASS' ELSE 'FAIL' END || ' (' || v_total || ' steps, ' || v_failed || ' failed) ' || v_json;
END
$rh$;
ROLLBACK;
