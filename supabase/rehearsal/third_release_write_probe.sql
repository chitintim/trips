-- THIRD RELEASE WRITE PROBE: the writes of the front end that was live BEFORE the third release (17efa9b; its functions are those of f755f5b), and one insert, update and delete on every table the archive guard sits on.
-- IT IS NOT THE WRITES OF THE SITE LIVE BEFORE ROUND 4 (43c61163). Of the 96 database functions that site calls, this file calls 40; it writes payments straight into the table, which that site does not do;
-- and its bookings carry no amount. A PASS here alone does not show that that site keeps working. That is shown by: `npm run test:db`, suite `oldsite` (43c61163's own contract suite, every function and
-- table write it makes, on the new migrations); and, on the database itself, by running payment_write_probe.sql and round4_write_probe.sql beside this file.
-- Run it in the SQL editor (not the read-only CLI) BEFORE the first migration and AFTER each one. It ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK: nothing is kept, nothing is sent.
-- PASS is "PROBE PASS (n steps, 0 failed)". The number of steps is the same every time, except that calendar_feed_links adds 3 once 20261223100000 is in.
-- After the money lockdown (20261223160000, a week later) the direct money writes of part A are refused by design: do not expect PASS then.
-- Two refusals are INTENDED from 20261223150000 on (the probe expects them then, and a success before): a member who did not pay or add an expense cannot change its amount through
-- save_expense (hint money_locked), and an itemised receipt's total cannot be changed on its own (hint itemised_total). A third comes with the expense version: a save from a form
-- opened before somebody's claim is refused (hint stale).
-- Part A runs as a signed-in person (row security applies), on the private planning test trip: an organiser (the site admin) and one existing user added inside the transaction.
-- Part B runs as the owner with the admin's sign-in claims, so every trigger sees a signed-in write; row security does not apply there. No names or ids are printed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TEMP TABLE _probe (n int GENERATED ALWAYS AS IDENTITY, step text, ok boolean, detail text) ON COMMIT DROP;
CREATE TEMP TABLE _ids (k text PRIMARY KEY, v uuid) ON COMMIT DROP;
CREATE FUNCTION pg_temp.id(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v FROM _ids WHERE k = p_k $f$;

DO $$
DECLARE
  k text;
BEGIN
  INSERT INTO _ids SELECT 'trip', '7e577e57-0000-4000-8000-000000000001';
  INSERT INTO _ids SELECT 'src', '7e577e57-0000-4000-8000-000000000002';
  INSERT INTO _ids SELECT 'me', id FROM public.users WHERE role::text = 'admin' ORDER BY id LIMIT 1;
  INSERT INTO _ids SELECT 'm', u.id FROM public.users u WHERE u.role::text <> 'admin'
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.user_id = u.id AND p.trip_id IN (pg_temp.id('trip'), pg_temp.id('src'))) ORDER BY u.id LIMIT 1;
  -- a second person on neither test trip, for joining and adding
  INSERT INTO _ids SELECT 'm2', u.id FROM public.users u WHERE u.role::text <> 'admin' AND u.id <> pg_temp.id('m')
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.user_id = u.id AND p.trip_id IN (pg_temp.id('trip'), pg_temp.id('src'))) ORDER BY u.id DESC LIMIT 1;
  IF pg_temp.id('me') IS NULL OR pg_temp.id('m') IS NULL OR pg_temp.id('m2') IS NULL THEN
    RAISE EXCEPTION 'PROBE FAIL [setup: need a site admin and two users on neither test trip]';
  END IF;
  FOREACH k IN ARRAY ARRAY['e', 'ei', 'line', 'plan', 'todo', 'sec', 'opt', 'place', 'booking', 'prop', 'chk', 'carry', 'vote', 'sel', 'comment', 'react', 'note', 'msg', 'act', 'turn', 'pay', 'b_e', 'b_ei', 'b_line', 'b_sec', 'b_opt', 'b_user', 'b_new', 'spay', 'q', 'q2', 'qev', 'bk', 'any', 'ann', 'chk2', 'payn', 'payn2', 'payn3', 'es', 'esl', 'ec', 'ecl', 'ed', 'edl', 'nt', 'ntc', 'rc', 'rcl', 'mnote', 'sp', 'sp2', 'adhoc', 'owed', 'owede', 'owed2', 'owede2'] LOOP
    INSERT INTO _ids VALUES (k, gen_random_uuid());
  END LOOP;
  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (pg_temp.id('trip'), pg_temp.id('m'), 'participant')
    ON CONFLICT (trip_id, user_id) DO UPDATE SET active = true;
  UPDATE public.trips SET settlement_snapshot = NULL, settlement_snapshot_at = NULL, settlement_snapshot_by = NULL WHERE id = pg_temp.id('trip');
END
$$;

-- one statement; p_as = 'me' / 'm' / 'm2' (signed in, row security on), 'anon' (signed out) or 'owner' (the admin's claims, row security off). A write that touches no row fails too.
-- p_refusal: the hint this step is expected to be refused with (NULL = must succeed)
CREATE FUNCTION pg_temp.p(p_step text, p_as text, p_sql text, p_refusal text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_uid uuid := pg_temp.id(CASE WHEN p_as IN ('m', 'm2') THEN p_as ELSE 'me' END);
  v_n integer; v_hint text; v_err text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  BEGIN
    IF p_as = 'anon' THEN SET LOCAL ROLE anon; ELSIF p_as <> 'owner' THEN SET LOCAL ROLE authenticated; END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RESET ROLE;
    IF v_n = 0 THEN v_err := 'no row was touched'; END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    v_err := SQLSTATE || ' ' || left(SQLERRM, 100);
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  INSERT INTO _probe (step, ok, detail) VALUES (p_step,
    CASE WHEN p_refusal IS NULL THEN v_err IS NULL ELSE v_err IS NOT NULL AND v_hint = p_refusal END,
    coalesce(v_err, CASE WHEN p_refusal IS NULL THEN '' ELSE 'expected a refusal: ' || p_refusal END));
END
$f$;

-- what a write left behind: the condition must be true (looked at by the owner)
CREATE FUNCTION pg_temp.chk(p_step text, p_condition text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v boolean;
BEGIN
  EXECUTE 'select ' || p_condition INTO v;
  INSERT INTO _probe (step, ok, detail) VALUES (p_step, v IS TRUE, CASE WHEN v IS TRUE THEN '' ELSE 'the write did not leave what it should' END);
END
$f$;

-- The profile picture, as the storage server writes it (supabase/tests/fixtures/storage-objects-live-shape.md): first it asks as the person, with a statement it
-- always rolls back; then it writes as its own role. "Replace" is ON CONFLICT on the current-version index, which is partial: the predicate must be named.
CREATE FUNCTION pg_temp.upsert(p_name text, p_owner uuid, p_version text, p_probe boolean DEFAULT true) RETURNS text LANGUAGE sql AS $f$
  SELECT format('insert into storage.objects(name, bucket_id, owner, owner_id, metadata, version, is_delete_marker, is_versioned) values (%L, ''avatars'', %L, %L, ''{"mimetype":"image/jpeg","size":1}'', %L, false, %L)'
    || ' on conflict (bucket_id, name collate "C") where archived_at is null do update set owner = excluded.owner, owner_id = excluded.owner_id, metadata = excluded.metadata, version = excluded.version%s returning bucket_id, name, version',
    p_name, p_owner, p_owner::text, p_version, p_probe, CASE WHEN p_probe THEN '' ELSE ', is_delete_marker = excluded.is_delete_marker, is_versioned = excluded.is_versioned' END)
$f$;
-- "remove": what the person is asked about, and what the server then runs
CREATE FUNCTION pg_temp.remove(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT format('delete from storage.objects where bucket_id = ''avatars'' and name collate "C" = any(array[%L]) and archived_at is null returning name', p_name)
$f$;
-- one step: exactly one row, as the person 'm' with row security (p_after NULL; rolled back) or as the storage server (kept until the end; p_after must then be true)
CREATE FUNCTION pg_temp.st(p_step text, p_sql text, p_after text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_uid uuid := pg_temp.id('m');
  v_n integer; v_err text; v_ok boolean := true;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_after IS NULL THEN json_build_object('sub', v_uid, 'role', 'authenticated')::text ELSE '{"role":"service_role"}' END, true);
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN p_after IS NULL THEN v_uid::text ELSE '' END, true);
  PERFORM set_config('request.jwt.claim.role', CASE WHEN p_after IS NULL THEN 'authenticated' ELSE 'service_role' END, true);
  PERFORM set_config('storage.allow_delete_query', 'true', true);
  BEGIN
    IF p_after IS NULL THEN SET LOCAL ROLE authenticated; ELSE SET LOCAL ROLE service_role; END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF p_after IS NULL THEN RAISE EXCEPTION USING ERRCODE = 'PRUND'; END IF;
    RESET ROLE;
  EXCEPTION WHEN SQLSTATE 'PRUND' THEN
    RESET ROLE;
  WHEN OTHERS THEN
    RESET ROLE;
    v_err := SQLSTATE || ' ' || left(SQLERRM, 100);
  END;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', '', true);
  IF v_err IS NULL AND v_n IS DISTINCT FROM 1 THEN v_err := 'rows ' || coalesce(v_n::text, 'unknown') || ', expected 1'; END IF;
  IF v_err IS NULL AND p_after IS NOT NULL THEN
    EXECUTE 'select ' || p_after INTO v_ok;
    IF v_ok IS NOT TRUE THEN v_err := 'the write did not leave what it should'; END IF;
  END IF;
  INSERT INTO _probe (step, ok, detail) VALUES (p_step, v_err IS NULL, coalesce(v_err, ''));
END
$f$;

-- ===== A. what the live front end does, signed in =====
DO $$
DECLARE
  t uuid := pg_temp.id('trip'); me uuid := pg_temp.id('me'); m uuid := pg_temp.id('m'); e uuid := pg_temp.id('e'); ei uuid := pg_temp.id('ei');
  v_a boolean := to_regprocedure('public.delete_expense(uuid)') IS NOT NULL;   -- money part A is in
  v_exp jsonb; v_split jsonb;
  pub uuid := gen_random_uuid();
  nt uuid := pg_temp.id('nt'); rc uuid := pg_temp.id('rc'); rcl uuid := pg_temp.id('rcl'); sp uuid := pg_temp.id('sp'); sp2 uuid := pg_temp.id('sp2');
  m2 uuid := pg_temp.id('m2'); q uuid := pg_temp.id('q'); q2 uuid := pg_temp.id('q2');
  pic text; stored text;
  opt1 text; v_ask boolean := to_regprocedure('public.record_payment(uuid,uuid,numeric,text,uuid,uuid,text,date,boolean,boolean)') IS NOT NULL;
  -- record_payment exactly as the live front end calls it: nine named arguments, no p_ask_duplicate
  pay9 text := 'select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 1, p_note => null, p_client_id => %L::uuid, p_from_user => %L::uuid, p_method => ''Cash'', p_paid_on => current_date, p_confirm_over => true)';
  stamp text := '(select updated_at from public.expenses where id = %L)';
BEGIN
  PERFORM pg_temp.p('old.dashboard', 'me', 'select public.my_dashboard()');
  -- public trips (20261223148000): a new public trip of its own. What its member does, and the one thing the live app shows somebody who is not on it: the card.
  PERFORM pg_temp.p('old.public.create', 'me', format('select public.create_trip_v2(%L::jsonb, null, %L::uuid)', jsonb_build_object('name', 'probe public', 'location', 'probe place', 'start_date', current_date + 30, 'end_date', current_date + 31, 'is_public', true), pub));
  PERFORM pg_temp.p('old.public.member_is_on_it', 'owner', format('insert into public.trip_participants(trip_id, user_id, role) values (%L, %L, ''participant'')', pub, m));
  PERFORM pg_temp.p('old.public.member.trip', 'm', format('select 1 from public.trips where id = %L', pub));
  PERFORM pg_temp.p('old.public.member.own_row', 'm', format('select 1 from public.trip_participants where trip_id = %L and user_id = %L', pub, m));
  PERFORM pg_temp.p('old.public.member.note', 'm', format('insert into public.trip_notes(trip_id, user_id, content) values (%L, %L, ''probe'')', pub, m));
  PERFORM pg_temp.p('old.public.member.dashboard', 'm', format('select 1 from jsonb_array_elements(public.my_dashboard()) x where x -> ''trip'' ->> ''id'' = %L and (x ->> ''is_member'')::boolean', pub));
  PERFORM pg_temp.p('old.public.non_member.card', 'm2', format('select 1 from jsonb_array_elements(public.my_dashboard()) x where x -> ''trip'' ->> ''id'' = %L and not (x ->> ''is_member'')::boolean and (x -> ''trip'' ->> ''is_public'')::boolean and x -> ''trip'' ->> ''name'' = ''probe public'' and x -> ''trip'' ->> ''location'' = ''probe place'' and x -> ''trip'' ->> ''start_date'' is not null and (x ->> ''participant_count'')::int = 2', pub));
  PERFORM pg_temp.p('old.reply', 'm', format('update public.trip_participants set confirmation_status = ''confirmed'', conditional_type = ''none'', conditional_date = null where trip_id=%L and user_id=%L', t, m));
  PERFORM pg_temp.p('old.reminders_mute', 'm', format('update public.trip_participants set reminders_muted = reminders_muted where trip_id=%L and user_id=%L', t, m));
  PERFORM pg_temp.p('old.trip.edit', 'me', format('update public.trips set name = name where id=%L', t));
  PERFORM pg_temp.p('old.trip.receipt_notices', 'me', format('update public.trips set receipt_notices_enabled = receipt_notices_enabled where id=%L', t));
  PERFORM pg_temp.p('old.invite.make', 'me', format('select * from public.create_trip_invitation(%L)', t));
  PERFORM pg_temp.p('old.invite.delete', 'me', format('delete from public.invitations where trip_id=%L', t));
  PERFORM pg_temp.p('old.profile.payment_details', 'me', format('update public.users set payment_details = ''{"note":"probe"}''::jsonb where id=%L', me));
  PERFORM pg_temp.p('old.profile.name', 'm', format('update public.users set full_name = full_name, first_name = first_name where id=%L', m));
  PERFORM pg_temp.p('old.activity', 'm', format('insert into public.activity_feed(trip_id, actor, verb, entity, metadata) values (%L, %L, ''probe'', ''{}'', ''{}'')', t, m));

  -- people, before any money (removal gives their open to-dos back to "anyone" from 20261223110000: no error on any screen)
  PERFORM pg_temp.p('old.todo.for_member', 'me', format('insert into public.trip_actions(trip_id,title,created_by,assigned_to) values (%L,''probe 0'',%L,%L)', t, me, m));
  PERFORM pg_temp.p('old.person.remove', 'me', format('update public.trip_participants set active = false, updated_at = now() where trip_id=%L and user_id=%L', t, m));
  PERFORM pg_temp.p('old.person.add_back', 'me', format('update public.trip_participants set active = true, updated_at = now() where trip_id=%L and user_id=%L', t, m));

  -- plan, to-dos, questions
  PERFORM pg_temp.p('old.plan.add', 'me', format('insert into public.trip_timeline_events(id,trip_id,event_date,title,created_by) values (%L,%L,current_date,''probe'',%L)', pg_temp.id('plan'), t, me));
  PERFORM pg_temp.p('old.plan.edit', 'me', format('update public.trip_timeline_events set title = ''probe 2'' where id=%L', pg_temp.id('plan')));
  PERFORM pg_temp.p('old.plan.delete', 'me', format('delete from public.trip_timeline_events where id=%L', pg_temp.id('plan')));
  PERFORM pg_temp.p('old.todo.add', 'me', format('insert into public.trip_actions(id,trip_id,title,created_by,assigned_to) values (%L,%L,''probe'',%L,%L)', pg_temp.id('todo'), t, me, m));
  PERFORM pg_temp.p('old.todo.done', 'm', format('update public.trip_actions set completed_at = now(), completed_by = %L where id=%L', m, pg_temp.id('todo')));
  PERFORM pg_temp.p('old.todo.tick', 'm', format('insert into public.trip_action_completions(action_id,user_id,trip_id) values (%L,%L,%L)', pg_temp.id('todo'), m, t));
  PERFORM pg_temp.p('old.todo.untick', 'm', format('delete from public.trip_action_completions where action_id=%L', pg_temp.id('todo')));
  PERFORM pg_temp.p('old.question.add', 'me', format('insert into public.planning_sections(id,trip_id,section_type,title) values (%L,%L,''activities'',''probe'')', pg_temp.id('sec'), t));
  PERFORM pg_temp.p('old.question.edit', 'me', format('update public.planning_sections set title = ''probe 2'' where id=%L', pg_temp.id('sec')));
  PERFORM pg_temp.p('old.option.add', 'me', format('insert into public.options(id,section_id,title) values (%L,%L,''probe'')', pg_temp.id('opt'), pg_temp.id('sec')));
  PERFORM pg_temp.p('old.option.edit', 'me', format('update public.options set title = ''probe 2'' where id=%L', pg_temp.id('opt')));
  PERFORM pg_temp.p('old.vote', 'm', format('insert into public.option_votes(option_id,user_id) values (%L,%L)', pg_temp.id('opt'), m));
  PERFORM pg_temp.p('old.vote.remove', 'm', format('delete from public.option_votes where option_id=%L and user_id=%L', pg_temp.id('opt'), m));
  PERFORM pg_temp.p('old.choice', 'm', format('insert into public.selections(option_id,user_id) values (%L,%L)', pg_temp.id('opt'), m));
  PERFORM pg_temp.p('old.choice.edit', 'm', format('update public.selections set metadata = ''{}'' where option_id=%L and user_id=%L', pg_temp.id('opt'), m));
  PERFORM pg_temp.p('old.choice.remove', 'm', format('delete from public.selections where option_id=%L and user_id=%L', pg_temp.id('opt'), m));
  PERFORM pg_temp.p('old.pass', 'm', format('insert into public.question_passes(section_id,user_id,kind) values (%L,%L,''no_preference'')', pg_temp.id('sec'), m));
  PERFORM pg_temp.p('old.pass.remove', 'm', format('delete from public.question_passes where section_id=%L and user_id=%L', pg_temp.id('sec'), m));
  PERFORM pg_temp.p('old.option.delete', 'me', format('delete from public.options where id=%L', pg_temp.id('opt')));
  PERFORM pg_temp.p('old.place.add', 'me', format('insert into public.places(id,trip_id,name) values (%L,%L,''probe'')', pg_temp.id('place'), t));
  PERFORM pg_temp.p('old.place.edit', 'me', format('update public.places set name = ''probe 2'' where id=%L', pg_temp.id('place')));
  PERFORM pg_temp.p('old.booking.add', 'me', format('insert into public.bookings(id,trip_id,title,booked_by) values (%L,%L,''probe'',%L)', pg_temp.id('booking'), t, me));
  PERFORM pg_temp.p('old.booking.edit', 'me', format('update public.bookings set status = ''cancelled'', updated_at = now() where id=%L', pg_temp.id('booking')));
  PERFORM pg_temp.p('old.suggestion.add', 'me', format('insert into public.ai_proposals(id,trip_id,created_by,actions) values (%L,%L,%L,''[]'')', pg_temp.id('prop'), t, me));
  PERFORM pg_temp.p('old.suggestion.approve', 'me', format('update public.ai_proposals set status = ''approved'', reviewed_by = %L, applied_at = now() where id=%L', me, pg_temp.id('prop')));

  -- joining and people
  PERFORM pg_temp.p('old.invite.for_join', 'me', format('select * from public.create_trip_invitation(%L)', t));
  PERFORM set_config('app.probe_code', (SELECT code FROM public.invitations WHERE trip_id = t ORDER BY created_at DESC, code LIMIT 1), true);
  PERFORM pg_temp.p('old.time_zone', 'm', 'select public.set_my_time_zone(''Europe/London'')');
  PERFORM pg_temp.p('old.person.add', 'me', format('select public.add_trip_participant(%L::uuid, %L::uuid)', t, m2));
  PERFORM pg_temp.p('old.person.role', 'me', format('select public.set_participant_role(%L::uuid, %L::uuid, ''organizer'')', t, m2));
  PERFORM pg_temp.p('old.invite.preview.signed_out', 'anon', format('select * from public.get_invitation_preview(%L)', current_setting('app.probe_code', true)));
  PERFORM pg_temp.p('old.invite.validate.signed_out', 'anon', format('select 1 from public.validate_invitation_code(%L) where is_valid', current_setting('app.probe_code', true)));
  PERFORM pg_temp.p('old.join_link.already_on', 'm', format('select public.join_trip_via_link(%L)', current_setting('app.probe_code', true)));
  PERFORM pg_temp.p('old.profile.full_save', 'm', format('update public.users set full_name = full_name, first_name = first_name, last_name = last_name, avatar_url = avatar_url, avatar_data = avatar_data, email_notifications_enabled = email_notifications_enabled where id=%L', m));
  -- the live app's one email switch promises that off stops everything (20261224100000 makes a second switch; a direct write of the old one must set both)
  PERFORM pg_temp.p('old.emails.off', 'm', format('update public.users set email_notifications_enabled = false where id=%L', m));
  PERFORM pg_temp.chk('old.emails.off_means_off', format('(select not u.email_notifications_enabled and coalesce((to_jsonb(u) ->> ''personal_emails_enabled'')::boolean, false) is false from public.users u where u.id=%L)', m));
  PERFORM pg_temp.p('old.emails.on', 'm', format('update public.users set email_notifications_enabled = true where id=%L', m));
  PERFORM pg_temp.chk('old.emails.on_means_on', format('(select u.email_notifications_enabled and coalesce((to_jsonb(u) ->> ''personal_emails_enabled'')::boolean, true) from public.users u where u.id=%L)', m));
  -- an organiser changes somebody's reply straight in the table (old screens still may)
  PERFORM pg_temp.p('old.person.reply_by_organiser', 'me', format('update public.trip_participants set confirmation_status = ''interested'' where trip_id=%L and user_id=%L', t, m2));
  PERFORM pg_temp.p('old.upload.receipt', 'm', format('insert into storage.objects(bucket_id, name, owner) values (''receipts'', %L, %L)', m::text || '/probe-' || e::text || '.jpg', m));
  PERFORM pg_temp.p('old.upload.avatar', 'm', format('insert into storage.objects(bucket_id, name, owner) values (''avatars'', %L, %L)', m::text || '/probe-' || e::text || '.jpg', m));
  PERFORM pg_temp.p('old.announcement.make', 'me', format('insert into public.site_announcements(id, title, body_md, ends_at, created_by) values (%L, ''probe'', ''probe'', now() + interval ''1 day'', %L)', pg_temp.id('ann'), me));
  PERFORM pg_temp.p('old.announcement.dismiss', 'm', format('insert into public.announcement_dismissals(announcement_id, user_id) values (%L, %L)', pg_temp.id('ann'), m));

  -- questions, decisions, bookings, own plans and travel through their functions
  PERFORM pg_temp.p('old.rpc.save_question', 'me', format('select public.save_question(%L::jsonb, %L::jsonb, %L::uuid)', jsonb_build_object('trip_id', t, 'section_type', 'activities', 'title', 'probe q'), '[{"title":"probe a"},{"title":"probe b"}]', q));
  PERFORM pg_temp.p('old.rpc.save_question_2', 'me', format('select public.save_question(%L::jsonb, %L::jsonb, %L::uuid)', jsonb_build_object('trip_id', t, 'section_type', 'activities', 'title', 'probe q2'), '[{"title":"probe c"}]', q2));
  opt1 := (SELECT id::text FROM public.options WHERE section_id = q ORDER BY title LIMIT 1);
  PERFORM pg_temp.p('old.rpc.suggest_option', 'm', format('select public.suggest_option(%L::uuid, ''probe suggestion'')', q));
  PERFORM pg_temp.p('old.rpc.put_on_plan', 'me', format('select public.put_on_plan(%L::uuid, %L::jsonb, %L::uuid)', opt1, jsonb_build_object('title', 'probe', 'event_date', current_date), pg_temp.id('qev')));
  PERFORM pg_temp.p('old.rpc.decide_question', 'me', format('select public.decide_question(%L::uuid, %L::uuid)', q, opt1));
  PERFORM pg_temp.p('old.rpc.mark_booked', 'me', format('select public.mark_booked(%L::uuid)', opt1));
  PERFORM pg_temp.p('old.rpc.unmark_booked', 'me', format('select public.unmark_booked(%L::uuid)', opt1));
  PERFORM pg_temp.p('old.rpc.delete_question', 'me', format('select public.delete_question(%L::uuid)', q2));
  PERFORM pg_temp.p('old.rpc.save_booking', 'me', format('select public.save_booking(%L::jsonb, NULL, NULL, %L::uuid)', jsonb_build_object('trip_id', t, 'title', 'probe', 'status', 'reserved'), pg_temp.id('bk')));
  PERFORM pg_temp.p('old.rpc.save_my_plan_item', 'm', format('select public.save_my_plan_item(%L::uuid, NULL, %L::jsonb)', t, jsonb_build_object('title', 'probe', 'date', current_date + 1)));
  PERFORM pg_temp.p('old.rpc.set_my_travel', 'm', format('select public.set_my_travel(%L::uuid, %L::jsonb, ''{}''::uuid[])', t, jsonb_build_array(jsonb_build_object('direction', 'arrival', 'date', current_date + 1))));
  PERFORM pg_temp.p('old.todo.anyone', 'me', format('insert into public.trip_actions(id,trip_id,title,created_by,who_mode) values (%L,%L,''probe any'',%L,''anyone'')', pg_temp.id('any'), t, me));
  PERFORM pg_temp.p('old.rpc.claim_todo', 'm', format('select public.claim_todo(''action'', %L::uuid, ''claim'')', pg_temp.id('any')));
  PERFORM pg_temp.p('old.checklist.add', 'me', format('insert into public.trip_checklists(id,trip_id,title,created_by) values (%L,%L,''probe'',%L)', pg_temp.id('chk2'), t, me));
  PERFORM pg_temp.p('old.checklist.tick', 'me', format('update public.trip_checklists set done = true where id=%L', pg_temp.id('chk2')));

  -- freeze and unfreeze, before the payments below
  PERFORM pg_temp.p('old.rpc.freeze', 'me', format('select public.freeze_settlements(%L::uuid, ''{"transactions":[]}''::jsonb, ''[]''::jsonb, ARRAY(select id from public.settlements where trip_id=%L and status not in (''suggested'',''confirmed'')))', t, t));
  PERFORM pg_temp.p('old.rpc.unfreeze', 'me', format('select public.unfreeze_settlements(%L::uuid)', t));

  -- money: saved through save_expense, itemised receipts and payments written directly (as the live front end does)
  v_exp := jsonb_build_object('trip_id', t, 'paid_by', me, 'amount', 30, 'currency', 'GBP', 'description', 'probe', 'payment_date', current_date);
  v_split := jsonb_build_array(jsonb_build_object('user_id', me, 'amount', 15, 'split_type', 'equal'), jsonb_build_object('user_id', m, 'amount', 15, 'split_type', 'equal'));
  PERFORM pg_temp.p('old.expense.add', 'me', format('select public.save_expense(%L::jsonb, %L::jsonb, %L::uuid)', v_exp, v_split, e));
  PERFORM pg_temp.p('old.expense.member_edits_words', 'm', format('select public.save_expense(''{"description":"probe 2"}'', null, %L::uuid, ' || stamp || ')', e, e));
  PERFORM pg_temp.p('new.expense.member_changes_amount', 'm', format('select public.save_expense(''{"amount":40}'', %L::jsonb, %L::uuid, ' || stamp || ')',
    jsonb_build_array(jsonb_build_object('user_id', me, 'amount', 40, 'split_type', 'custom')), e, e), CASE WHEN v_a THEN 'money_locked' END);
  PERFORM pg_temp.p('old.expense.payer_changes_amount', 'me', format('select public.save_expense(''{"amount":40}'', %L::jsonb, %L::uuid, ' || stamp || ')',
    jsonb_build_array(jsonb_build_object('user_id', me, 'amount', 40, 'split_type', 'custom')), e, e));
  PERFORM pg_temp.p('old.expense.delete', 'me', format('delete from public.expenses where id=%L', e));
  PERFORM pg_temp.p('old.expense.undo', 'me', format('select public.restore_expense(%L::uuid)', e));
  PERFORM pg_temp.p('old.itemised.add', 'me', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values (%L,%L,%L,10,''GBP'',''probe'',true,''unallocated'')', ei, t, me));
  PERFORM pg_temp.p('old.itemised.lines', 'me', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',1,10,10,10)', pg_temp.id('line'), ei));
  PERFORM pg_temp.p('old.itemised.link', 'me', format('insert into public.expense_allocation_links(expense_id,trip_id,code,created_by) values (%L,%L,%L,%L)', ei, t, upper(substr(md5(ei::text), 1, 8)), me));
  PERFORM pg_temp.p('old.itemised.claim', 'm', format('select public.set_my_receipt_claims(%L::uuid, %L::jsonb)', ei, jsonb_build_array(jsonb_build_object('line_item_id', pg_temp.id('line'), 'quantity', 1, 'amount_owed', 10))));
  PERFORM pg_temp.p('new.itemised.total_changed_alone', 'me', format('select public.save_expense(''{"amount":11}'', null, %L::uuid, ' || stamp || ')', ei, ei), CASE WHEN v_a THEN 'itemised_total' END);
  PERFORM pg_temp.p('old.rpc.respond_to_receipt', 'm', format('select public.respond_to_receipt(%L::uuid, ''done'')', ei));
  PERFORM pg_temp.p('old.rpc.reitemize', 'me', format('select public.reitemize_expense(%L::uuid, ''{}''::jsonb, %L::jsonb)', ei, jsonb_build_array(jsonb_build_object('id', pg_temp.id('line'), 'name_original', 'probe', 'quantity', 1, 'unit_price', 10, 'subtotal', 10, 'total_amount', 10))));
  PERFORM pg_temp.p('old.itemised.unlink', 'me', format('delete from public.expense_allocation_links where expense_id=%L', ei));
  PERFORM pg_temp.p('old.payment.record', 'm', format('select public.record_payment(%L::uuid, %L::uuid, 1, null, %L::uuid)', t, me, pg_temp.id('pay')));
  PERFORM pg_temp.p('old.payment.confirm', 'me', format('update public.settlements set status = ''confirmed'' where trip_id=%L and from_user_id=%L and status = ''marked_paid''', t, m));
  -- the same payment from both phones, as the live front end records it: both are written, nobody is asked
  PERFORM pg_temp.p('old.payment.record_named', 'm', format(pay9, t, me, pg_temp.id('payn'), m));
  PERFORM pg_temp.p('old.payment.same_from_other_phone', 'me', format(pay9, t, me, pg_temp.id('payn2'), m));
  PERFORM pg_temp.p('old.payment.both_written', 'owner', format('select 1 where (select count(*) from public.settlements where client_id in (%L, %L)) = 2', pg_temp.id('payn'), pg_temp.id('payn2')));
  -- the new front end asks first: from 20261223150000 it is refused and nothing is written
  PERFORM pg_temp.p('new.payment.asked_first', 'm', CASE WHEN v_ask THEN format('select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 1, p_note => null, p_client_id => %L::uuid, p_confirm_over => true, p_ask_duplicate => true)', t, me, pg_temp.id('payn3')) ELSE 'select 1' END,
    CASE WHEN v_ask THEN 'possible_duplicate' END);
  PERFORM pg_temp.p('new.payment.nothing_written', 'owner', format('select 1 where not exists (select 1 from public.settlements where client_id = %L)', pg_temp.id('payn3')));
  -- a balance is brought over only when it is really owed (20261224140000): a trip of the probe's own where the member owes the organiser one pound
  PERFORM pg_temp.p('old.carryover.debt.trip', 'owner', format('insert into public.trips(id,name,location,created_by,start_date,end_date) values (%L,''probe owed'',''x'',%L,current_date-10,current_date-9)', pg_temp.id('owed'), me));
  PERFORM pg_temp.p('old.carryover.debt.people', 'owner', format('insert into public.trip_participants(trip_id,user_id) values (%L,%L), (%L,%L) on conflict (trip_id,user_id) do update set active = true', pg_temp.id('owed'), me, pg_temp.id('owed'), m));
  PERFORM pg_temp.p('old.carryover.debt.expense', 'owner', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description) values (%L,%L,%L,1,''GBP'',''probe'')', pg_temp.id('owede'), pg_temp.id('owed'), me));
  PERFORM pg_temp.p('old.carryover.debt.split', 'owner', format('insert into public.expense_splits(expense_id,user_id,amount) values (%L,%L,1)', pg_temp.id('owede'), m));
  PERFORM pg_temp.p('old.carryover', 'me', format('insert into public.settlement_carryovers(trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values (%L,%L,%L,%L,1,''GBP'',%L)', t, pg_temp.id('owed'), m, me, me));


  -- an expense's version, and the two direct write paths of the live front end that the version triggers of 20261223150000 touch
  -- 1. INTENDED from 20261223150000: a claim (the status stays the same) moves the version, so a form opened before it is refused; before, it saves
  PERFORM pg_temp.p('old.version.receipt', 'me', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values (%L,%L,%L,30,''GBP'',''probe v'',true,''unallocated'')', pg_temp.id('es'), t, me));
  PERFORM pg_temp.p('old.version.lines', 'me', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',3,10,30,30)', pg_temp.id('esl'), pg_temp.id('es')));
  PERFORM pg_temp.p('old.version.claim_1', 'm', format('select public.set_my_receipt_claims(%L::uuid, %L::jsonb)', pg_temp.id('es'), jsonb_build_array(jsonb_build_object('line_item_id', pg_temp.id('esl'), 'quantity', 1))));
  PERFORM set_config('app.probe_stamp', (SELECT updated_at::text FROM public.expenses WHERE id = pg_temp.id('es')), true);
  PERFORM pg_temp.p('old.version.claim_2', 'm', format('select public.set_my_receipt_claims(%L::uuid, %L::jsonb)', pg_temp.id('es'), jsonb_build_array(jsonb_build_object('line_item_id', pg_temp.id('esl'), 'quantity', 2))));
  PERFORM pg_temp.p('new.version.form_opened_before_the_claim', 'me', format('select public.save_expense(''{"description":"probe v2"}'', null, %L::uuid, %L::timestamptz)', pg_temp.id('es'), current_setting('app.probe_stamp', true)),
    CASE WHEN v_a THEN 'stale' END);
  -- 2. itemised back to a plain split, written directly, on a receipt nobody has claimed
  PERFORM pg_temp.p('old.convert.receipt', 'me', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values (%L,%L,%L,10,''GBP'',''probe c'',true,''unallocated'')', pg_temp.id('ec'), t, me));
  PERFORM pg_temp.p('old.convert.lines', 'me', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',1,10,10,10)', pg_temp.id('ecl'), pg_temp.id('ec')));
  PERFORM pg_temp.p('old.convert.link', 'me', format('insert into public.expense_allocation_links(expense_id,trip_id,code,created_by) values (%L,%L,%L,%L)', pg_temp.id('ec'), t, upper(substr(md5(pg_temp.id('ec')::text), 1, 8)), me));
  PERFORM pg_temp.p('old.convert.expense', 'me', format('update public.expenses set ai_parsed = false, status = null where id=%L', pg_temp.id('ec')));
  PERFORM pg_temp.p('old.convert.unlink', 'me', format('delete from public.expense_allocation_links where expense_id=%L', pg_temp.id('ec')));
  PERFORM pg_temp.p('old.convert.lines_gone', 'me', format('delete from public.expense_line_items where expense_id=%L', pg_temp.id('ec')));
  PERFORM pg_temp.p('old.convert.splits', 'me', format('insert into public.expense_splits(expense_id,user_id,amount,split_type) values (%L,%L,5,''equal''), (%L,%L,5,''equal'') on conflict (expense_id,user_id) do update set amount = excluded.amount', pg_temp.id('ec'), me, pg_temp.id('ec'), m));
  -- 3. a half-made receipt cleaned up directly (the create roll-back path)
  PERFORM pg_temp.p('old.cleanup.receipt', 'me', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values (%L,%L,%L,10,''GBP'',''probe d'',true,''unallocated'')', pg_temp.id('ed'), t, me));
  PERFORM pg_temp.p('old.cleanup.lines', 'me', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',1,10,10,10)', pg_temp.id('edl'), pg_temp.id('ed')));
  PERFORM pg_temp.p('old.cleanup.delete', 'me', format('delete from public.expenses where id=%L', pg_temp.id('ed')));

  -- 4. the rest of the live front end's writes. Each is followed by a look at what it left (run as the owner): a call that answers but changes nothing fails.
  --    a new trip, a single-use code, the waitlist (on the new trip, so the test trip's replies are not touched)
  PERFORM pg_temp.p('old.trip.create', 'me', format('select public.create_trip_v2(%L::jsonb, null, %L::uuid)',
    jsonb_build_object('name', 'probe new', 'location', 'x', 'start_date', current_date + 30, 'end_date', current_date + 31, 'status', 'gathering_interest', 'is_public', false, 'time_zone', 'Europe/London'), nt));
  PERFORM pg_temp.chk('old.trip.create.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and role=''organizer'')', nt, me));
  PERFORM pg_temp.p('old.invite.single_use', 'me', format('select * from public.create_invitation(%L::uuid, now() + interval ''1 day'')', nt));
  PERFORM set_config('app.probe_single', (SELECT code FROM public.invitations WHERE trip_id = nt ORDER BY created_at DESC, code LIMIT 1), true);
  PERFORM pg_temp.p('old.invite.redeem', 'm', format('select public.redeem_invitation(%L)', current_setting('app.probe_single', true)));
  PERFORM pg_temp.chk('old.invite.redeem.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and active)', nt, m));
  PERFORM pg_temp.p('old.waitlist.setup', 'owner', format('update public.trips set confirmation_enabled = true, capacity_limit = 5 where id=%L', nt));
  PERFORM pg_temp.p('old.waitlist.setup_reply', 'owner', format('update public.trip_participants set confirmation_status = ''waitlist'' where trip_id=%L and user_id=%L', nt, m));
  PERFORM pg_temp.p('old.waitlist.offer', 'me', format('select public.offer_waitlist_place(%L::uuid, %L::uuid)', nt, m));
  PERFORM pg_temp.chk('old.waitlist.offer.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and waitlist_offer_expires_at > now())', nt, m));
  PERFORM pg_temp.p('old.waitlist.withdraw', 'me', format('select public.withdraw_waitlist_offer(%L::uuid, %L::uuid)', nt, m));
  PERFORM pg_temp.p('old.waitlist.move', 'me', format('update public.trip_participants set confirmation_status = ''pending'', confirmation_note = null where trip_id=%L and active = true and confirmation_status = ''waitlist''', nt));
  PERFORM pg_temp.chk('old.waitlist.move.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and confirmation_status = ''pending'')', nt, m));
  PERFORM pg_temp.p('old.replies.reset', 'me', format('select public.reset_trip_confirmations(%L::uuid, true)', nt));

  --    a member's note, group to-do tick, deleting a to-do and a thing to bring, editing and deleting an announcement
  PERFORM pg_temp.p('old.note.member_add', 'm', format('insert into public.trip_notes(id,trip_id,user_id,note_type,content) values (%L,%L,%L,''note'',''probe'')', pg_temp.id('mnote'), t, m));
  PERFORM pg_temp.p('old.note.member_delete', 'm', format('delete from public.trip_notes where id=%L', pg_temp.id('mnote')));
  PERFORM pg_temp.p('old.todo.group_tick', 'm', format('insert into public.trip_action_completions(action_id,user_id,trip_id,completed_at) values (%L,%L,%L,now()) on conflict (action_id,user_id) do nothing', pg_temp.id('todo'), m, t));
  PERFORM pg_temp.p('old.todo.delete', 'me', format('delete from public.trip_actions where id=%L', pg_temp.id('todo')));
  PERFORM pg_temp.p('old.checklist.delete', 'me', format('delete from public.trip_checklists where id=%L', pg_temp.id('chk2')));
  PERFORM pg_temp.p('old.announcement.edit', 'me', format('update public.site_announcements set body_md = ''probe 2'' where id=%L', pg_temp.id('ann')));
  PERFORM pg_temp.p('old.announcement.delete', 'me', format('delete from public.site_announcements where id=%L', pg_temp.id('ann')));

  --    who had what, leftovers, the reply-by date and reopening, on an itemised receipt made as the live front end makes it
  PERFORM pg_temp.p('old.claims.receipt', 'me', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status,participant_ids) values (%L,%L,%L,30,''GBP'',''probe r'',true,''unallocated'',array[%L,%L]::uuid[])', rc, t, me, me, m));
  PERFORM pg_temp.p('old.claims.lines', 'me', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',3,10,30,30)', rcl, rc));
  PERFORM pg_temp.p('old.claims.set', 'me', format('select public.set_receipt_claims(%L::uuid, %L::jsonb)', rc, jsonb_build_array(jsonb_build_object('line_item_id', rcl, 'user_ids', jsonb_build_array(m)))));
  PERFORM pg_temp.chk('old.claims.set.stored', format('exists (select 1 from public.expense_item_claims where line_item_id=%L and user_id=%L)', rcl, m));
  PERFORM pg_temp.p('old.claims.clear', 'me', format('select public.set_receipt_claims(%L::uuid, %L::jsonb)', rc, jsonb_build_array(jsonb_build_object('line_item_id', rcl, 'user_ids', '[]'::jsonb))));
  PERFORM pg_temp.chk('old.claims.clear.stored', format('not exists (select 1 from public.expense_item_claims where line_item_id=%L)', rcl));
  PERFORM pg_temp.p('old.claims.sent', 'owner', format('update public.expenses set claims_sent_at = now(), claim_deadline = now() + interval ''2 days'' where id=%L', rc));
  PERFORM pg_temp.p('old.claims.reply_done', 'm', format('select public.respond_to_receipt(%L::uuid, ''done'')', rc));
  PERFORM pg_temp.p('old.claims.reply_undo', 'm', format('select public.respond_to_receipt(%L::uuid, ''undo'')', rc));
  PERFORM pg_temp.chk('old.claims.reply_undo.stored', format('not exists (select 1 from public.expense_claim_responses where expense_id=%L)', rc));
  PERFORM pg_temp.p('old.claims.extend', 'me', format('select public.extend_receipt_deadline(%L::uuid, now() + interval ''4 days'')', rc));
  PERFORM pg_temp.chk('old.claims.extend.stored', format('(select claim_deadline from public.expenses where id=%L) > now() + interval ''3 days''', rc));
  PERFORM pg_temp.p('old.claims.leftovers_preview', 'me', format('select public.share_receipt_leftovers(%L::uuid, ''everyone'', null, true)', rc));
  PERFORM pg_temp.chk('old.claims.leftovers_preview.nothing_written', format('not exists (select 1 from public.expense_item_claims where line_item_id=%L)', rcl));
  PERFORM pg_temp.p('old.claims.leftovers', 'me', format('select public.share_receipt_leftovers(%L::uuid, ''everyone'', null, false)', rc));
  PERFORM pg_temp.chk('old.claims.leftovers.stored', format('(select count(*) from public.expense_item_claims where line_item_id=%L) = 2', rcl));
  PERFORM pg_temp.p('old.claims.apply_preview', 'me', format('select public.apply_receipt_deadline(%L::uuid, true)', rc));
  PERFORM pg_temp.p('old.claims.apply', 'me', format('select public.apply_receipt_deadline(%L::uuid)', rc));
  PERFORM pg_temp.chk('old.claims.apply.stored', format('(select claims_closed_at from public.expenses where id=%L) is not null', rc));
  PERFORM pg_temp.p('old.claims.reopen', 'me', format('select public.reopen_receipt_claims(%L::uuid, null)', rc));
  PERFORM pg_temp.chk('old.claims.reopen.stored', format('(select claims_closed_at from public.expenses where id=%L) is null', rc));

  --    payments: "it hasn't arrived", take back, on someone's behalf, removing one recorded by hand
  PERFORM pg_temp.p('old.payment.suggested', 'owner', format('insert into public.settlements(id,trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values (%L,%L,%L,%L,2,''GBP'',''suggested'',now(),%L), (%L,%L,%L,%L,3,''GBP'',''suggested'',now(),%L)', sp, t, m, me, me, sp2, t, m2, m, me));
  PERFORM pg_temp.p('old.payment.mark_paid', 'm', format('update public.settlements set status = ''marked_paid'', payment_method = ''Cash'', notes = null, settled_at = now() where id=%L and status = ''suggested''', sp));
  PERFORM pg_temp.p('old.payment.not_arrived', 'me', format('update public.settlements set receipt_disputed_at = now() where id=%L and status = ''marked_paid'' and receipt_disputed_at is null', sp));
  PERFORM pg_temp.chk('old.payment.not_arrived.stored', format('(select receipt_disputed_at from public.settlements where id=%L) is not null', sp));
  PERFORM pg_temp.p('old.payment.take_back', 'm', format('update public.settlements set status = ''suggested'' where id=%L and status = ''marked_paid''', sp));
  PERFORM pg_temp.chk('old.payment.take_back.stored', format('(select status = ''suggested'' and receipt_disputed_at is null from public.settlements where id=%L)', sp));
  PERFORM pg_temp.p('old.payment.on_behalf_paid', 'me', format('update public.settlements set status = ''marked_paid'' where id=%L and status = ''suggested''', sp2));
  PERFORM pg_temp.p('old.payment.on_behalf_confirmed', 'me', format('update public.settlements set status = ''confirmed'' where id=%L and status = ''marked_paid''', sp2));
  PERFORM pg_temp.p('old.payment.on_behalf_logged', 'me', format('insert into public.activity_feed(trip_id, actor, verb, entity, metadata) values (%L, %L, ''settlement_recorded_on_behalf'', ''{}'', ''{}'')', t, me));
  PERFORM pg_temp.p('old.payment.by_hand', 'm', format('select public.record_payment(p_trip_id => %L::uuid, p_to_user => %L::uuid, p_amount => 4, p_note => null, p_client_id => %L::uuid, p_confirm_over => true)', t, me, pg_temp.id('adhoc')));
  PERFORM pg_temp.p('old.payment.by_hand_removed', 'm', format('select public.delete_recorded_payment((select id from public.settlements where client_id=%L))', pg_temp.id('adhoc')));
  PERFORM pg_temp.chk('old.payment.by_hand_removed.stored', format('not exists (select 1 from public.settlements where client_id=%L)', pg_temp.id('adhoc')));

  -- 5. joining by link, leaving and the profile picture (added with the contact hotfix 20261223147000; each passes before and after it)
  PERFORM pg_temp.p('old.join_link.make', 'me', format('select * from public.create_trip_invitation(%L)', nt));
  PERFORM set_config('app.probe_link', (SELECT code FROM public.invitations WHERE trip_id = nt AND multi_use ORDER BY created_at DESC, code LIMIT 1), true);
  PERFORM pg_temp.p('old.join_link.remove_first', 'owner', format('delete from public.trip_participants where trip_id=%L and user_id=%L', nt, m));
  PERFORM pg_temp.p('old.join_link.new_person', 'm', format('select public.join_trip_via_link(%L)', current_setting('app.probe_link', true)));
  PERFORM pg_temp.chk('old.join_link.new_person.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and active)', nt, m));
  IF to_regprocedure('public.leave_trip(uuid)') IS NOT NULL THEN
    PERFORM pg_temp.p('old.leave', 'm', format('select public.leave_trip(%L::uuid)', nt));
    PERFORM pg_temp.chk('old.leave.stored', format('exists (select 1 from public.trip_participants where trip_id=%L and user_id=%L and not active)', nt, m));
  END IF;
  -- the app uploads <user id>/avatar.jpg with "replace": that needs INSERT, SELECT and UPDATE on the person's own row. A probe name is used, so no real picture
  -- is touched. (The app has no "remove picture" at present; the delete is kept working for it.)
  pic := m::text || '/probe-upsert-' || e::text || '.jpg';
  stored := format('(select count(*) = 1 and bool_and(version = %%L and owner = %L and not is_versioned and archived_at is null) from storage.objects where bucket_id = ''avatars'' and name = %L)', m, pic);
  PERFORM pg_temp.st('old.avatar.upload', pg_temp.upsert(pic, m, 'probe-1'));
  PERFORM pg_temp.st('old.avatar.upload.stored', pg_temp.upsert(pic, m, 'probe-1', false), format(stored, 'probe-1'));
  PERFORM pg_temp.st('old.avatar.list_own', format('select name from storage.objects where bucket_id = ''avatars'' and name = %L and archived_at is null', pic));
  PERFORM pg_temp.st('old.avatar.replace', pg_temp.upsert(pic, m, 'probe-2'));
  PERFORM pg_temp.st('old.avatar.replace.stored', pg_temp.upsert(pic, m, 'probe-2', false), format(stored, 'probe-2'));
  PERFORM pg_temp.st('old.avatar.delete', pg_temp.remove(pic));
  PERFORM pg_temp.st('old.avatar.delete.stored', pg_temp.remove(pic), format('not exists (select 1 from storage.objects where bucket_id = ''avatars'' and name = %L)', pic));
END
$$;

-- ===== B. insert, update and delete on every table under the archive guard, as a signed-in write (the trigger runs on each) =====
DO $$
DECLARE
  t uuid := pg_temp.id('trip'); me uuid := pg_temp.id('me'); m uuid := pg_temp.id('m'); e uuid := pg_temp.id('b_e'); ei uuid := pg_temp.id('b_ei'); sec uuid := pg_temp.id('b_sec'); opt uuid := pg_temp.id('b_opt');
  line uuid := pg_temp.id('b_line'); bu uuid := pg_temp.id('b_user'); bn uuid := pg_temp.id('b_new'); s uuid := pg_temp.id('spay');
  v_cal boolean := to_regclass('public.calendar_feed_links') IS NOT NULL;
BEGIN
  PERFORM pg_temp.p('trips.insert', 'owner', format('insert into public.trips(id,name,location,created_by,start_date,end_date) values (%L,''probe'',''x'',%L,current_date+30,current_date+31)', bn, me));
  PERFORM pg_temp.p('trips.update', 'owner', format('update public.trips set name = ''probe 2'' where id=%L', bn));
  PERFORM pg_temp.p('trip_participants.insert', 'owner', format('insert into public.trip_participants(trip_id,user_id) values (%L,%L) on conflict (trip_id,user_id) do update set active = true', bn, m));
  PERFORM pg_temp.p('trip_participants.update', 'owner', format('update public.trip_participants set confirmation_note = ''probe'' where trip_id=%L and user_id=%L', bn, m));
  PERFORM pg_temp.p('invitations.insert', 'owner', format('insert into public.invitations(id,trip_id,code,created_by) values (%L,%L,%L,%L)', bu, t, upper(substr(md5(bu::text), 1, 12)), me));
  PERFORM pg_temp.p('invitations.update', 'owner', format('update public.invitations set max_uses = 2 where id=%L', bu));
  PERFORM pg_temp.p('expenses.insert', 'owner', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description) values (%L,%L,%L,2,''GBP'',''probe'')', e, t, me));
  PERFORM pg_temp.p('expenses.insert_itemised', 'owner', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description,ai_parsed,status) values (%L,%L,%L,10,''GBP'',''probe'',true,''unallocated'')', ei, t, me));
  PERFORM pg_temp.p('expenses.update', 'owner', format('update public.expenses set description = ''probe 2'' where id=%L', e));
  PERFORM pg_temp.p('expense_splits.insert', 'owner', format('insert into public.expense_splits(expense_id,user_id,amount) values (%L,%L,2)', e, me));
  PERFORM pg_temp.p('expense_splits.update', 'owner', format('update public.expense_splits set amount = 2 where expense_id=%L', e));
  PERFORM pg_temp.p('expense_line_items.insert', 'owner', format('insert into public.expense_line_items(id,expense_id,line_number,name_original,quantity,unit_price,subtotal,total_amount) values (%L,%L,1,''probe'',1,10,10,10)', line, ei));
  PERFORM pg_temp.p('expense_line_items.update', 'owner', format('update public.expense_line_items set notes = ''probe'' where id=%L', line));
  PERFORM pg_temp.p('expense_item_claims.insert', 'owner', format('insert into public.expense_item_claims(line_item_id,user_id,expense_id,quantity_claimed,amount_owed) values (%L,%L,%L,1,10)', line, me, ei));
  PERFORM pg_temp.p('expense_item_claims.update', 'owner', format('update public.expense_item_claims set confirmed = true where line_item_id=%L', line));
  PERFORM pg_temp.p('expense_claim_responses.insert', 'owner', format('insert into public.expense_claim_responses(expense_id,user_id,response) values (%L,%L,''done'') on conflict (expense_id,user_id) do update set response = ''done''', ei, me));
  PERFORM pg_temp.p('expense_claim_responses.update', 'owner', format('update public.expense_claim_responses set responded_at = now() where expense_id=%L', ei));
  PERFORM pg_temp.p('expense_allocation_links.insert', 'owner', format('insert into public.expense_allocation_links(expense_id,trip_id,code,created_by) values (%L,%L,%L,%L)', ei, t, upper(substr(md5(line::text), 1, 8)), me));
  PERFORM pg_temp.p('expense_allocation_links.update', 'owner', format('update public.expense_allocation_links set expires_at = now() + interval ''1 day'' where expense_id=%L', ei));
  PERFORM pg_temp.p('settlements.insert', 'owner', format('insert into public.settlements(id,trip_id,from_user_id,to_user_id,amount,currency,status,settled_at,created_by) values (%L,%L,%L,%L,1,''GBP'',''marked_paid'',now(),%L)', s, t, me, m, me));
  PERFORM pg_temp.p('settlements.update', 'owner', format('update public.settlements set notes = ''probe'' where id=%L', s));
  -- and one the other way round, into the new trip, where both have to be
  PERFORM pg_temp.p('settlement_carryovers.debt.trip', 'owner', format('insert into public.trips(id,name,location,created_by,start_date,end_date) values (%L,''probe owed 2'',''x'',%L,current_date-10,current_date-9)', pg_temp.id('owed2'), me));
  PERFORM pg_temp.p('settlement_carryovers.debt.people', 'owner', format('insert into public.trip_participants(trip_id,user_id) values (%L,%L), (%L,%L), (%L,%L) on conflict (trip_id,user_id) do update set active = true', pg_temp.id('owed2'), me, pg_temp.id('owed2'), m, bn, me));
  PERFORM pg_temp.p('settlement_carryovers.debt.expense', 'owner', format('insert into public.expenses(id,trip_id,paid_by,amount,currency,description) values (%L,%L,%L,1,''GBP'',''probe'')', pg_temp.id('owede2'), pg_temp.id('owed2'), m));
  PERFORM pg_temp.p('settlement_carryovers.debt.split', 'owner', format('insert into public.expense_splits(expense_id,user_id,amount) values (%L,%L,1)', pg_temp.id('owede2'), me));
  PERFORM pg_temp.p('settlement_carryovers.insert', 'owner', format('insert into public.settlement_carryovers(id,trip_id,source_trip_id,from_user_id,to_user_id,amount,currency,created_by) values (%L,%L,%L,%L,%L,1,''GBP'',%L)', pg_temp.id('carry'), bn, pg_temp.id('owed2'), me, m, me));
  PERFORM pg_temp.p('settlement_carryovers.update', 'owner', format('update public.settlement_carryovers set amount = 2 where id=%L', pg_temp.id('carry')));
  PERFORM pg_temp.p('planning_sections.insert', 'owner', format('insert into public.planning_sections(id,trip_id,section_type,title) values (%L,%L,''activities'',''probe'')', sec, t));
  PERFORM pg_temp.p('planning_sections.update', 'owner', format('update public.planning_sections set title = ''probe 2'' where id=%L', sec));
  PERFORM pg_temp.p('options.insert', 'owner', format('insert into public.options(id,section_id,title) values (%L,%L,''probe'')', opt, sec));
  PERFORM pg_temp.p('options.update', 'owner', format('update public.options set title = ''probe 2'' where id=%L', opt));
  PERFORM pg_temp.p('option_votes.insert', 'owner', format('insert into public.option_votes(option_id,user_id) values (%L,%L)', opt, me));
  PERFORM pg_temp.p('option_votes.update', 'owner', format('update public.option_votes set rank = 1 where option_id=%L', opt));
  PERFORM pg_temp.p('selections.insert', 'owner', format('insert into public.selections(option_id,user_id) values (%L,%L)', opt, me));
  PERFORM pg_temp.p('selections.update', 'owner', format('update public.selections set metadata = ''{}'' where option_id=%L', opt));
  PERFORM pg_temp.p('question_passes.insert', 'owner', format('insert into public.question_passes(section_id,user_id,kind) values (%L,%L,''no_preference'')', sec, m));
  PERFORM pg_temp.p('question_passes.update', 'owner', format('update public.question_passes set kind = ''none_for_me'' where section_id=%L', sec));
  PERFORM pg_temp.p('comments.insert', 'owner', format('insert into public.comments(id,option_id,user_id,content) values (%L,%L,%L,''probe'')', pg_temp.id('comment'), opt, me));
  PERFORM pg_temp.p('comments.update', 'owner', format('update public.comments set content = ''probe 2'' where id=%L', pg_temp.id('comment')));
  PERFORM pg_temp.p('reactions.insert', 'owner', format('insert into public.reactions(id,trip_id,user_id,option_id,emoji) values (%L,%L,%L,%L,''+'')', pg_temp.id('react'), t, me, opt));
  PERFORM pg_temp.p('reactions.update', 'owner', format('update public.reactions set emoji = ''-'' where id=%L', pg_temp.id('react')));
  PERFORM pg_temp.p('places.insert', 'owner', format('insert into public.places(id,trip_id,name) values (%L,%L,''probe'')', bu, t));
  PERFORM pg_temp.p('places.update', 'owner', format('update public.places set address = ''probe'' where id=%L', bu));
  PERFORM pg_temp.p('bookings.insert', 'owner', format('insert into public.bookings(id,trip_id,title,booked_by) values (%L,%L,''probe'',%L)', bu, t, me));
  PERFORM pg_temp.p('bookings.update', 'owner', format('update public.bookings set notes = ''probe'' where id=%L', bu));
  PERFORM pg_temp.p('trip_timeline_events.insert', 'owner', format('insert into public.trip_timeline_events(id,trip_id,event_date,title,created_by) values (%L,%L,current_date,''probe'',%L)', bu, t, me));
  PERFORM pg_temp.p('trip_timeline_events.update', 'owner', format('update public.trip_timeline_events set title = ''probe 2'' where id=%L', bu));
  PERFORM pg_temp.p('trip_actions.insert', 'owner', format('insert into public.trip_actions(id,trip_id,title,created_by) values (%L,%L,''probe'',%L)', bu, t, me));
  PERFORM pg_temp.p('trip_actions.update', 'owner', format('update public.trip_actions set title = ''probe 2'' where id=%L', bu));
  PERFORM pg_temp.p('trip_action_completions.insert', 'owner', format('insert into public.trip_action_completions(action_id,user_id,trip_id) values (%L,%L,%L)', bu, me, t));
  PERFORM pg_temp.p('trip_action_completions.update', 'owner', format('update public.trip_action_completions set completed_at = now() where action_id=%L', bu));
  PERFORM pg_temp.p('trip_checklists.insert', 'owner', format('insert into public.trip_checklists(id,trip_id,title,created_by) values (%L,%L,''probe'',%L)', pg_temp.id('chk'), t, me));
  PERFORM pg_temp.p('trip_checklists.update', 'owner', format('update public.trip_checklists set done = true where id=%L', pg_temp.id('chk')));
  PERFORM pg_temp.p('trip_notes.insert', 'owner', format('insert into public.trip_notes(id,trip_id,user_id,content) values (%L,%L,%L,''probe'')', pg_temp.id('note'), t, me));
  PERFORM pg_temp.p('trip_notes.update', 'owner', format('update public.trip_notes set content = ''probe 2'' where id=%L', pg_temp.id('note')));
  PERFORM pg_temp.p('trip_chat_messages.insert', 'owner', format('insert into public.trip_chat_messages(id,trip_id,user_id,role,content,thread_user_id) values (%L,%L,%L,''user'',''probe'',%L)', pg_temp.id('msg'), t, me, me));
  PERFORM pg_temp.p('trip_chat_messages.update', 'owner', format('update public.trip_chat_messages set content = ''probe 2'' where id=%L', pg_temp.id('msg')));
  PERFORM pg_temp.p('trip_chat_threads.insert', 'owner', format('insert into public.trip_chat_threads(trip_id,user_id) values (%L,%L) on conflict (trip_id,user_id) do update set last_seen_at = now()', bn, me));
  PERFORM pg_temp.p('trip_chat_threads.update', 'owner', format('update public.trip_chat_threads set last_seen_at = now() where trip_id=%L', bn));
  PERFORM pg_temp.p('trip_chat_settings.insert', 'owner', format('insert into public.trip_chat_settings(trip_id) values (%L)', bn));
  PERFORM pg_temp.p('trip_chat_settings.update', 'owner', format('update public.trip_chat_settings set updated_at = now() where trip_id=%L', bn));
  PERFORM pg_temp.p('ai_proposals.insert', 'owner', format('insert into public.ai_proposals(id,trip_id,created_by,actions) values (%L,%L,%L,''[]'')', bu, t, me));
  PERFORM pg_temp.p('ai_proposals.update', 'owner', format('update public.ai_proposals set status = ''rejected'' where id=%L', bu));
  PERFORM pg_temp.p('chat_actions.insert', 'owner', format('insert into public.chat_actions(id,trip_id,user_id,turn_id,kind,params,preview,basis,requires) values (%L,%L,%L,%L,''probe'',''{}'',''{}'',''{}'',''tap'')', pg_temp.id('act'), t, me, pg_temp.id('turn')));
  PERFORM pg_temp.p('chat_actions.update', 'owner', format('update public.chat_actions set status = ''dismissed'' where id=%L', pg_temp.id('act')));
  IF v_cal THEN
    PERFORM pg_temp.p('calendar_feed_links.insert', 'owner', format('insert into public.calendar_feed_links(id,user_id,trip_id,token_hash) values (%L,%L,%L,%L)', bu, me, bn, md5(bu::text) || md5(bn::text)));
    PERFORM pg_temp.p('calendar_feed_links.update', 'owner', format('update public.calendar_feed_links set revoked_at = now() where id=%L', bu));
    PERFORM pg_temp.p('calendar_feed_links.delete', 'owner', format('delete from public.calendar_feed_links where id=%L', bu));
  END IF;

  -- deletes, children first
  PERFORM pg_temp.p('chat_actions.delete', 'owner', format('delete from public.chat_actions where id=%L', pg_temp.id('act')));
  PERFORM pg_temp.p('ai_proposals.delete', 'owner', format('delete from public.ai_proposals where id=%L', bu));
  PERFORM pg_temp.p('trip_chat_settings.delete', 'owner', format('delete from public.trip_chat_settings where trip_id=%L', bn));
  PERFORM pg_temp.p('trip_chat_threads.delete', 'owner', format('delete from public.trip_chat_threads where trip_id=%L', bn));
  PERFORM pg_temp.p('trip_chat_messages.delete', 'owner', format('delete from public.trip_chat_messages where id=%L', pg_temp.id('msg')));
  PERFORM pg_temp.p('trip_notes.delete', 'owner', format('delete from public.trip_notes where id=%L', pg_temp.id('note')));
  PERFORM pg_temp.p('trip_checklists.delete', 'owner', format('delete from public.trip_checklists where id=%L', pg_temp.id('chk')));
  PERFORM pg_temp.p('trip_action_completions.delete', 'owner', format('delete from public.trip_action_completions where action_id=%L', bu));
  PERFORM pg_temp.p('trip_actions.delete', 'owner', format('delete from public.trip_actions where id=%L', bu));
  PERFORM pg_temp.p('trip_timeline_events.delete', 'owner', format('delete from public.trip_timeline_events where id=%L', bu));
  PERFORM pg_temp.p('bookings.delete', 'owner', format('delete from public.bookings where id=%L', bu));
  PERFORM pg_temp.p('places.delete', 'owner', format('delete from public.places where id=%L', bu));
  PERFORM pg_temp.p('reactions.delete', 'owner', format('delete from public.reactions where id=%L', pg_temp.id('react')));
  PERFORM pg_temp.p('comments.delete', 'owner', format('delete from public.comments where id=%L', pg_temp.id('comment')));
  PERFORM pg_temp.p('question_passes.delete', 'owner', format('delete from public.question_passes where section_id=%L', sec));
  PERFORM pg_temp.p('selections.delete', 'owner', format('delete from public.selections where option_id=%L', opt));
  PERFORM pg_temp.p('option_votes.delete', 'owner', format('delete from public.option_votes where option_id=%L', opt));
  PERFORM pg_temp.p('options.delete', 'owner', format('delete from public.options where id=%L', opt));
  PERFORM pg_temp.p('planning_sections.delete', 'owner', format('delete from public.planning_sections where id=%L', sec));
  PERFORM pg_temp.p('settlement_carryovers.delete', 'owner', format('delete from public.settlement_carryovers where id=%L', pg_temp.id('carry')));
  PERFORM pg_temp.p('settlements.delete', 'owner', format('delete from public.settlements where id=%L', s));
  PERFORM pg_temp.p('expense_allocation_links.delete', 'owner', format('delete from public.expense_allocation_links where expense_id=%L', ei));
  PERFORM pg_temp.p('expense_claim_responses.delete', 'owner', format('delete from public.expense_claim_responses where expense_id=%L', ei));
  PERFORM pg_temp.p('expense_item_claims.delete', 'owner', format('delete from public.expense_item_claims where line_item_id=%L', line));
  PERFORM pg_temp.p('expense_line_items.delete', 'owner', format('delete from public.expense_line_items where id=%L', line));
  PERFORM pg_temp.p('expense_splits.delete', 'owner', format('delete from public.expense_splits where expense_id=%L', e));
  PERFORM pg_temp.p('expenses.delete', 'owner', format('delete from public.expenses where id in (%L,%L)', e, ei));
  PERFORM pg_temp.p('invitations.delete', 'owner', format('delete from public.invitations where id=%L', bu));
  PERFORM pg_temp.p('trip_participants.delete', 'owner', format('delete from public.trip_participants where trip_id=%L and user_id=%L', bn, m));
  PERFORM pg_temp.p('trips.delete', 'owner', format('delete from public.trips where id=%L', bn));
END
$$;

DO $$
DECLARE v_n int; v_bad int; v_text text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE ok IS NOT TRUE) INTO v_n, v_bad FROM _probe;
  SELECT string_agg(step || ': ' || detail, ' | ' ORDER BY n) INTO v_text FROM (SELECT n, step, detail FROM _probe WHERE NOT ok ORDER BY n LIMIT 25) f;
  RAISE EXCEPTION 'PROBE % (% steps, % failed)%', CASE WHEN v_bad = 0 AND v_n >= 246 THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$$;
ROLLBACK;
