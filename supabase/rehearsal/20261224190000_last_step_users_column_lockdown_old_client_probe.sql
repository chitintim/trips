-- OLD-CLIENT PROBE of the last step: run AFTER 20261224190000 (it rolls everything back). The reads and writes of the front end BEFORE the round-3 one (e51d403), as PostgREST would run them.
-- Each step says whether that screen is EXPECTED to break (refused, 42501) or to keep working. PROBE PASS = exactly the expected screens break. No row or value is printed; nothing is sent.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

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

-- the people: three EXISTING users who are on no trip, added to the private test trip inside this transaction (never named or printed)
DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  v_ids uuid[];
BEGIN
  SELECT array_agg(x.id) INTO v_ids FROM (SELECT u.id FROM public.users u WHERE u.deleted_at IS NULL AND u.role::text <> 'admin' AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.user_id = u.id) ORDER BY u.id LIMIT 2) x;
  IF coalesce(array_length(v_ids, 1), 0) < 2 THEN
    PERFORM pg_temp.rh_rec('setup.people', false, 'need 2 existing users who are on no trip and are not site admins');
    RETURN;
  END IF;
  UPDATE public.trips SET archived_at = NULL, confirmation_enabled = true, capacity_limit = NULL, confirmation_deadline = NULL, status = 'gathering_interest',
    start_date = current_date + 30, end_date = current_date + 33 WHERE id = v_trip;
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_ids[1], 'organizer'), (v_trip, v_ids[2], 'participant');
  PERFORM pg_temp.rh_call(v_ids[1], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[1]));
  PERFORM pg_temp.rh_call(v_ids[2], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[2]));
  INSERT INTO _rh_ctx VALUES ('trip', v_trip::text), ('o', v_ids[1]::text), ('g', v_ids[2]::text);
  PERFORM pg_temp.rh_rec('setup.people', true, 'an organiser and a person who is going');
END
$rh$;

DO $rh$
DECLARE
  v_trip uuid := pg_temp.rh_ctx('trip')::uuid; v_o uuid := pg_temp.rh_ctx('o')::uuid; v_g uuid := pg_temp.rh_ctx('g')::uuid;
  v_a uuid := (SELECT u.id FROM public.users u WHERE u.role::text = 'admin' AND u.deleted_at IS NULL ORDER BY u.id LIMIT 1);
  r record;
  v_q jsonb;
  v_sql text;
BEGIN
  IF v_o IS NULL THEN RETURN; END IF;
  -- {t} = the trip, {o} = the organiser, {g} = the person calling unless said otherwise
  FOR r IN SELECT * FROM (VALUES
    ('BREAKS trip page: who is on the trip (user:user_id(*))', 'g', false, $q$select to_jsonb(count(*)) from (select tp.*, u.* from public.trip_participants tp join public.users u on u.id = tp.user_id where tp.trip_id = {t}) q$q$),
    ('BREAKS every screen that needs your own row: permissions, profile, join page, dashboard (users select *)', 'g', false, $q$select to_jsonb(count(*)) from (select * from public.users where id = {g}) q$q$),
    ('BREAKS Expenses tab (payer and splits with email)', 'g', false, $q$select to_jsonb(count(*)) from (select e.id, u.id, u.full_name, u.first_name, u.email, u.avatar_url, u.avatar_data from public.expenses e join public.users u on u.id = e.paid_by where e.trip_id = {t}) q$q$),
    ('BREAKS Plan tab questions (answers and votes with email)', 'g', false, $q$select to_jsonb(count(*)) from (select s.id, u.id, u.full_name, u.first_name, u.email, u.avatar_url, u.avatar_data from public.planning_sections s join public.options o on o.section_id = s.id join public.option_votes v on v.option_id = o.id join public.users u on u.id = v.user_id where s.trip_id = {t}) q$q$),
    ('BREAKS Notes (author with email)', 'g', false, $q$select to_jsonb(count(*)) from (select n.id, u.id, u.full_name, u.first_name, u.email, u.avatar_url, u.avatar_data from public.trip_notes n join public.users u on u.id = n.user_id where n.trip_id = {t}) q$q$),
    ('BREAKS Welcome screen after joining (user:users(*))', 'g', false, $q$select to_jsonb(count(*)) from (select u.* from public.trip_participants tp join public.users u on u.id = tp.user_id where tp.trip_id = {t} limit 5) q$q$),
    ('BREAKS Settle up, carry over from another trip (email)', 'o', false, $q$select to_jsonb(count(*)) from (select tp.user_id, u.full_name, u.email from public.trip_participants tp join public.users u on u.id = tp.user_id where tp.trip_id = {t}) q$q$),
    ('BREAKS site admin list of people (users select *)', 'a', false, $q$select to_jsonb(count(*)) from (select * from public.users order by created_at desc) q$q$),
    ('BREAKS, silently: the device time zone is no longer noted at sign-in (users.time_zone)', 'g', false, $q$select to_jsonb(count(*)) from (select time_zone from public.users where id = {g}) q$q$),
    ('works receipt claim page: who claimed a line (names only)', 'g', true, $q$select to_jsonb(count(*)) from (select c.id, u.id, u.full_name, u.avatar_url, u.avatar_data from public.expense_item_claims c join public.users u on u.id = c.user_id) q$q$),
    ('works finishing sign-up: profile update, then the name', 'g', true, $q$update public.users set full_name = 'Probe Person' where id = {g}$q$),
    ('works reading only a name', 'g', true, $q$select to_jsonb(count(*)) from (select full_name from public.users where id = {g}) q$q$),
    ('works saving how to be paid', 'g', true, $q$update public.users set payment_details = '{"note":"probe"}'::jsonb where id = {g}$q$),
    ('works the old email switch', 'g', true, $q$update public.users set email_notifications_enabled = true where id = {g}$q$),
    ('works the trip list', 'g', true, $q$select public.my_dashboard()$q$),
    ('works opening a trip (no people)', 'g', true, $q$select to_jsonb(count(*)) from (select * from public.trips where id = {t}) q$q$)
  ) AS x(step, who, works, sql)
  LOOP
    v_sql := replace(replace(replace(r.sql, '{t}', quote_literal(v_trip)), '{o}', quote_literal(v_o)), '{g}', quote_literal(v_g));
    v_q := pg_temp.rh_call(CASE r.who WHEN 'o' THEN v_o WHEN 'a' THEN v_a ELSE v_g END, 'authenticated', v_sql);
    PERFORM pg_temp.rh_rec(r.step, CASE WHEN r.works THEN (v_q ->> 'ok')::boolean ELSE NOT (v_q ->> 'ok')::boolean AND v_q ->> 'code' = '42501' END, coalesce(v_q ->> 'code', 'ran'));
  END LOOP;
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
  RAISE EXCEPTION '%', 'PROBE ' || CASE WHEN v_all THEN 'PASS' ELSE 'FAIL' END || ' (' || v_total || ' steps, ' || v_failed || ' failed) ' || v_json;
END
$rh$;
ROLLBACK;
