-- PUBLIC TRIPS AND CODE LOCK HOTFIX REHEARSAL (generated from supabase/rehearsal/rehearsal_public_hotfix.template.sql by scripts/build-rehearsal-public-hotfix.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223148000_public_trips_and_code_lock_hotfix.sql, makes six people and three trips inside the transaction, tries both attacks,
-- does what members, non-members and invitees must still be able to do, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS (n steps, 0 failed)" or "REHEARSAL FAIL (...)". No real person or trip is read or written; no email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223148000_public_trips_and_code_lock_hotfix.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

-- one statement as p_who ('anon' = signed out; 'service' = the storage server's own role, no row security) with row security on; returns the rows touched
-- or returned, or the refusal. p_undo rolls the statement back again (the storage server's permission probe).
CREATE FUNCTION pg_temp.run(p_who text, p_sql text, p_undo boolean DEFAULT false, p_ip text DEFAULT NULL, OUT n integer, OUT state text, OUT hint text, OUT msg text) LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_who = 'anon' THEN '{"role":"anon"}' WHEN p_who = 'service' THEN '{"role":"service_role"}' ELSE json_build_object('sub', p_who, 'role', 'authenticated')::text END, true);
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN p_who IN ('anon', 'service') THEN '' ELSE p_who END, true);
  PERFORM set_config('request.jwt.claim.role', CASE WHEN p_who = 'anon' THEN 'anon' WHEN p_who = 'service' THEN 'service_role' ELSE 'authenticated' END, true);
  PERFORM set_config('request.headers', CASE WHEN p_ip IS NULL THEN '' ELSE json_build_object('cf-connecting-ip', p_ip)::text END, true);
  BEGIN
    IF p_who = 'anon' THEN SET LOCAL ROLE anon; ELSIF p_who = 'service' THEN SET LOCAL ROLE service_role; ELSE SET LOCAL ROLE authenticated; END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF p_undo THEN RAISE EXCEPTION USING ERRCODE = 'RHUND'; END IF;
    RESET ROLE;
  EXCEPTION WHEN SQLSTATE 'RHUND' THEN
    RESET ROLE;
  WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS hint = PG_EXCEPTION_HINT;
    state := SQLSTATE; msg := left(SQLERRM, 120);
    RESET ROLE;
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  PERFORM set_config('request.headers', '', true);
END
$f$;
-- the statement must succeed and touch or return exactly p_rows
CREATE FUNCTION pg_temp.does(p_step text, p_who text, p_rows integer, p_sql text, p_ip text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who, p_sql, false, p_ip);
  INSERT INTO _rehearsal VALUES (p_step, r.state IS NULL AND r.n IS NOT DISTINCT FROM p_rows, coalesce(r.state || ' ' || r.msg, 'rows ' || r.n));
END
$f$;
-- the statement must be refused with exactly this SQLSTATE and hint / message
CREATE FUNCTION pg_temp.refused(p_step text, p_who text, p_state text, p_like text, p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who, p_sql);
  INSERT INTO _rehearsal VALUES (p_step, r.state IS NOT DISTINCT FROM p_state AND (coalesce(r.hint, '') = p_like OR coalesce(r.msg, '') LIKE p_like),
    coalesce(r.state || ' ' || r.msg, 'it was allowed, rows ' || r.n));
END
$f$;
CREATE FUNCTION pg_temp.chk(p_step text, p_ok boolean) RETURNS void LANGUAGE sql AS $f$ INSERT INTO _rehearsal VALUES (p_step, p_ok IS TRUE, NULL) $f$;

DO $rh$
DECLARE
  o uuid := gen_random_uuid();   -- organises the public trip
  m uuid := gen_random_uuid();   -- on it
  s uuid := gen_random_uuid();   -- a stranger: any account
  j uuid := gen_random_uuid();   -- joins by link
  k uuid := gen_random_uuid();   -- redeems a single-use code
  t uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); ts uuid := gen_random_uuid();
  q uuid := gen_random_uuid(); opt uuid := gen_random_uuid(); act uuid := gen_random_uuid();
  u uuid; i integer; tab text; v_link text;
  single text := upper(substr(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 1, 20));
  loose text := upper(substr(md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text), 1, 20));
  attacker text := '203.0.113.9'; invitee text := '198.51.100.7';
  mk text := 'select public.create_trip_v2(%L::jsonb, null, %L::uuid)';
  trip jsonb := jsonb_build_object('name', 'rehearsal public', 'location', 'rehearsal place', 'start_date', current_date + 30, 'end_date', current_date + 33, 'is_public', true);
  card jsonb;
BEGIN
  FOREACH u IN ARRAY ARRAY[o, m, s, j, k] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u, 'rehearsal-' || u::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;

  PERFORM pg_temp.does('setup.public_trip', o::text, 1, format(mk, trip, t));
  INSERT INTO public.trip_participants (trip_id, user_id, role, confirmation_status) VALUES (t, m, 'participant', 'confirmed');
  UPDATE public.trips SET confirmation_message = 'SECRET-MESSAGE', full_cost_link = 'https://example.invalid/SECRET', estimated_accommodation_cost = 1234, accommodation_cost_currency = 'GBP' WHERE id = t;
  PERFORM pg_temp.does('setup.booking', o::text, 1, format('insert into public.bookings(trip_id,title,booked_by,confirmation_ref) values (%L,''x'',%L,''SECRET-REF'')', t, o));
  PERFORM pg_temp.does('setup.note', o::text, 1, format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''SECRET-NOTE'')', t, o));
  PERFORM pg_temp.does('setup.place', o::text, 1, format('insert into public.places(trip_id,name) values (%L,''x'')', t));
  PERFORM pg_temp.does('setup.plan', o::text, 1, format('insert into public.trip_timeline_events(trip_id,event_date,title,created_by) values (%L,current_date+30,''x'',%L)', t, o));
  PERFORM pg_temp.does('setup.question', o::text, 1, format('insert into public.planning_sections(id,trip_id,section_type,title) values (%L,%L,''activities'',''x'')', q, t));
  PERFORM pg_temp.does('setup.option', o::text, 1, format('insert into public.options(id,section_id,title) values (%L,%L,''x'')', opt, q));
  PERFORM pg_temp.does('setup.todo', o::text, 1, format('insert into public.trip_actions(id,trip_id,title,created_by) values (%L,%L,''x'',%L)', act, t, o));
  PERFORM pg_temp.does('setup.expense', o::text, 1, format('insert into public.expenses(trip_id,paid_by,amount,currency,description) values (%L,%L,10,''GBP'',''x'')', t, o));

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata) VALUES (t, o, 'probe', '{}', '{}');

  -- ===== hole 1: a stranger and the public trip =====
  FOREACH tab IN ARRAY ARRAY['trips', 'trip_participants', 'bookings', 'places', 'trip_notes', 'activity_feed', 'trip_actions', 'trip_timeline_events', 'planning_sections', 'expenses'] LOOP
    PERFORM pg_temp.does('stranger.reads_nothing.' || tab, s::text, 0, format('select 1 from public.%I where %I = %L', tab, CASE WHEN tab = 'trips' THEN 'id' ELSE 'trip_id' END, t));
    PERFORM pg_temp.does('member.reads.' || tab, m::text, CASE tab WHEN 'trip_participants' THEN 2 ELSE 1 END, format('select 1 from public.%I where %I = %L', tab, CASE WHEN tab = 'trips' THEN 'id' ELSE 'trip_id' END, t) || CASE WHEN tab = 'activity_feed' THEN ' limit 1' ELSE '' END);
  END LOOP;
  PERFORM pg_temp.refused('stranger.note', s::text, '42501', '%row-level security%', format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''spam'')', t, s));
  PERFORM pg_temp.refused('stranger.todo', s::text, '42501', '%row-level security%', format('insert into public.trip_actions(trip_id,title,created_by) values (%L,''x'',%L)', t, s));
  PERFORM pg_temp.refused('stranger.vote', s::text, '42501', '%row-level security%', format('insert into public.option_votes(option_id,user_id) values (%L,%L)', opt, s));
  PERFORM pg_temp.does('setup.strangers_own_trip', s::text, 1, format(mk, trip || '{"is_public":false}', ts));
  PERFORM pg_temp.refused('stranger.carry_out_of_it', s::text, '42501', '%row-level security%', format('insert into public.settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values (%L,%L,%L,%L,999,''GBP'',%L)', ts, t, m, s, s));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', s::text, true);
  SET LOCAL ROLE authenticated;
  SELECT x INTO card FROM jsonb_array_elements(public.my_dashboard()) x WHERE x -> 'trip' ->> 'id' = t::text;
  RESET ROLE;
  PERFORM pg_temp.chk('stranger.card.listed', card IS NOT NULL AND card -> 'trip' ->> 'name' = 'rehearsal public' AND card -> 'trip' ->> 'location' = 'rehearsal place' AND (card -> 'trip' ->> 'is_public')::boolean
    AND (card ->> 'is_member')::boolean = false AND (card ->> 'participant_count')::int = 2 AND (card ->> 'going')::int >= 1);
  PERFORM pg_temp.chk('stranger.card.only_the_card_columns', (SELECT string_agg(kk, ',' ORDER BY kk) FROM jsonb_object_keys(card -> 'trip') kk) = 'confirmation_deadline,confirmation_enabled,end_date,id,is_public,location,name,start_date,status,time_zone');
  PERFORM pg_temp.chk('stranger.card.no_secret', card::text NOT LIKE '%SECRET%' AND card::text NOT LIKE '%1234%');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', m, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', m::text, true);
  SET LOCAL ROLE authenticated;
  SELECT x INTO card FROM jsonb_array_elements(public.my_dashboard()) x WHERE x -> 'trip' ->> 'id' = t::text;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM pg_temp.chk('member.dashboard.whole_trip', (card ->> 'is_member')::boolean AND card -> 'trip' ->> 'confirmation_message' = 'SECRET-MESSAGE');

  PERFORM pg_temp.does('member.writes.note', m::text, 1, format('insert into public.trip_notes(trip_id,user_id,content) values (%L,%L,''mine'')', t, m));
  PERFORM pg_temp.does('member.writes.todo', m::text, 1, format('insert into public.trip_actions(trip_id,title,created_by) values (%L,''y'',%L)', t, m));
  PERFORM pg_temp.does('member.writes.vote', m::text, 1, format('insert into public.option_votes(option_id,user_id) values (%L,%L)', opt, m));
  PERFORM pg_temp.does('member.writes.expense', m::text, 1, format('insert into public.expenses(trip_id,paid_by,amount,currency,description) values (%L,%L,1,''GBP'',''y'')', t, m));
  PERFORM pg_temp.does('member.writes.reply', m::text, 1, format('update public.trip_participants set confirmation_status = ''interested'' where trip_id = %L and user_id = %L', t, m));

  -- ===== hole 2: the lock =====
  INSERT INTO public.invitations (code, created_by) VALUES (loose, o);   -- a personal code with no trip: the preview calls it "not found" and logs that
  PERFORM pg_temp.does('invite.make_link', o::text, 1, format('select * from public.create_trip_invitation(%L)', t));
  SELECT code INTO v_link FROM public.invitations WHERE trip_id = t ORDER BY created_at DESC LIMIT 1;
  PERFORM pg_temp.refused('lock.write_a_failure.signed_out', 'anon', '42501', 'permission denied for function log_invitation_attempt', format('select public.log_invitation_attempt(%L, false, ''x'')', v_link));
  PERFORM pg_temp.refused('lock.write_a_failure.signed_in', s::text, '42501', 'permission denied for function log_invitation_attempt', format('select public.log_invitation_attempt(%L, false, ''x'')', v_link));
  FOR i IN 1..40 LOOP
    PERFORM pg_temp.run('anon', format('select * from public.get_invitation_preview(%L)', loose), false, attacker);
  END LOOP;
  PERFORM pg_temp.chk('lock.failures_carry_the_address_and_stop_at_31', (SELECT count(*) FROM public.invitation_attempts WHERE host(ip_address) = attacker) = 31);
  PERFORM pg_temp.does('lock.invitee_still_validates', 'anon', 1, format('select 1 from public.validate_invitation_code(%L) where is_valid', loose), invitee);
  PERFORM pg_temp.does('lock.invitee_still_previews', 'anon', 1, format('select * from public.get_invitation_preview(%L)', v_link), invitee);
  PERFORM pg_temp.does('lock.the_attackers_own_address_is_locked', 'anon', 0, format('select * from public.get_invitation_preview(%L)', v_link), attacker);
  PERFORM pg_temp.does('lock.no_address_header_no_lock', 'anon', 1, format('select * from public.get_invitation_preview(%L)', v_link));
  -- what the sign-up function asks, as the server
  PERFORM pg_temp.does('signup.check.not_locked', 'service', 1, format('select 1 where not public.invitation_code_locked_out(%L)', v_link), attacker);
  PERFORM pg_temp.does('signup.check.reads_the_code', 'service', 1, format('select * from public.invitations where code = %L', v_link));
  PERFORM pg_temp.does('signup.check.logs_a_wrong_code', 'service', 1, 'select public.log_invitation_probe(''NOSUCHCODE'', false, ''invite-signup'')', attacker);
  PERFORM pg_temp.chk('signup.check.the_server_address_is_not_recorded', EXISTS (SELECT 1 FROM public.invitation_attempts WHERE code_attempted = 'NOSUCHCODE' AND ip_address IS NULL));
  -- sign-up makes the account (auth.users, as above); the app then accepts the invitation with these two calls
  PERFORM pg_temp.does('join.by_link', j::text, 1, format('select public.join_trip_via_link(%L)', v_link), invitee);
  PERFORM pg_temp.does('join.by_link.reads_the_trip', j::text, 1, format('select 1 from public.bookings where trip_id = %L', t));
  PERFORM pg_temp.does('create_trip.second', o::text, 1, format(mk, trip || '{"is_public":false}', t2));
  INSERT INTO public.invitations (trip_id, created_by, code) VALUES (t2, o, single);
  PERFORM pg_temp.does('join.by_single_use_code', k::text, 1, format('select public.redeem_invitation(%L)', single), invitee);
  PERFORM pg_temp.chk('join.by_single_use_code.stored', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = t2 AND user_id = k AND active));

  -- ===== grants =====
  PERFORM pg_temp.chk('grants.cards_signed_in_only', has_function_privilege('authenticated', 'public._public_trip_cards()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._public_trip_cards()', 'EXECUTE'));
  PERFORM pg_temp.chk('grants.request_ip_is_internal', NOT has_function_privilege('authenticated', 'public._request_ip()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public._request_ip()', 'EXECUTE'));
  PERFORM pg_temp.chk('rules.none_reads_is_public', NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ 'is_public'));
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail) ORDER BY ok) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all = 63 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
