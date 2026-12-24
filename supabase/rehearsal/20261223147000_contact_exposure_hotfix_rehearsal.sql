-- CONTACT EXPOSURE HOTFIX REHEARSAL (generated from supabase/rehearsal/rehearsal_contact_exposure_hotfix.template.sql by scripts/build-rehearsal-contact-hotfix.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223147000_contact_exposure_hotfix.sql, makes four people inside the transaction (auth.users -> handle_new_user), tries the attack
-- as one of them, does every legitimate thing that could be affected, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS (n steps, 0 failed)" or "REHEARSAL FAIL (...)". No real person or trip is read or written; no email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223147000_contact_exposure_hotfix.sql) =====
-- HOTFIX: one signed-in person could read another's email address and payment details without that person doing anything.
--
-- 1. public.trip_participants accepted a direct INSERT from the creator of any trip (grant to anon/authenticated + a policy that looks only at
--    the writer), so anybody could put anybody on their own trip and then read them as a trip-mate. Every way the app adds a person is a
--    SECURITY DEFINER function with its own rule (create_trip_v2, add_trip_participant, join_trip_via_link, redeem_invitation); those and the
--    service role are not affected. The app has not written this table directly since the second release.
-- 2. The avatars bucket could be listed by anybody, signed out included; its folder names are user ids. The bucket is public, so picture links
--    do not use this policy and still load. A person can still read their own objects, which replacing and deleting a picture need.
--
-- UPDATE needs no change: trip_id and user_id are immutable (guard_immutable_keys), and role and re-activation have their own guards.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

REVOKE INSERT ON public.trip_participants FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Avatar images are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
CREATE POLICY "Users can read their own avatar" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DO $$
BEGIN
  IF has_any_column_privilege('anon', 'public.trip_participants', 'INSERT') OR has_any_column_privilege('authenticated', 'public.trip_participants', 'INSERT') THEN
    RAISE EXCEPTION 'contact hotfix: a client role can still insert into trip_participants';
  END IF;
END
$$;
-- ===== END MIGRATION =====

-- one statement as p_who ('anon' = signed out; 'service' = the storage server's own role, no row security) with row security on; returns the rows touched
-- or returned, or the refusal. p_undo rolls the statement back again (the storage server's permission probe).
CREATE FUNCTION pg_temp.run(p_who text, p_sql text, p_undo boolean DEFAULT false, OUT n integer, OUT state text, OUT hint text, OUT msg text) LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_who = 'anon' THEN '{"role":"anon"}' WHEN p_who = 'service' THEN '{"role":"service_role"}' ELSE json_build_object('sub', p_who, 'role', 'authenticated')::text END, true);
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN p_who IN ('anon', 'service') THEN '' ELSE p_who END, true);
  PERFORM set_config('request.jwt.claim.role', CASE WHEN p_who = 'anon' THEN 'anon' WHEN p_who = 'service' THEN 'service_role' ELSE 'authenticated' END, true);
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
END
$f$;
-- the statement must succeed and touch or return exactly p_rows
CREATE FUNCTION pg_temp.does(p_step text, p_who text, p_rows integer, p_sql text, p_undo boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who, p_sql, p_undo);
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
-- ===== what the storage server sends (supabase/tests/fixtures/storage-objects-live-shape.md) =====
-- "upload with replace": INSERT ... ON CONFLICT on the current-version index. The permission probe (p_probe) has is_versioned = true and leaves the two flags alone.
CREATE FUNCTION pg_temp.upsert(p_name text, p_owner uuid, p_version text, p_probe boolean DEFAULT true) RETURNS text LANGUAGE sql AS $f$
  SELECT format('insert into storage.objects(name, bucket_id, owner, owner_id, metadata, version, is_delete_marker, is_versioned) values (%L, ''avatars'', %L, %L, ''{"mimetype":"image/jpeg","size":1}'', %L, false, %L)'
    || ' on conflict (bucket_id, name collate "C") where archived_at is null do update set owner = excluded.owner, owner_id = excluded.owner_id, metadata = excluded.metadata, version = excluded.version%s returning bucket_id, name, version',
    p_name, p_owner, p_owner::text, p_version, p_probe, CASE WHEN p_probe THEN '' ELSE ', is_delete_marker = excluded.is_delete_marker, is_versioned = excluded.is_versioned' END)
$f$;
-- "remove": what the caller is asked about, and what the server then runs
CREATE FUNCTION pg_temp.remove(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT format('delete from storage.objects where bucket_id = ''avatars'' and name collate "C" = any(array[%L]) and archived_at is null returning name', p_name)
$f$;
-- a whole upload: the caller is allowed (probe, undone), the server writes, and exactly one current row with this version is left
CREATE FUNCTION pg_temp.upload(p_step text, p_who uuid, p_name text, p_version text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record; w record;
BEGIN
  SELECT * INTO r FROM pg_temp.run(p_who::text, pg_temp.upsert(p_name, p_who, p_version), true);
  INSERT INTO _rehearsal VALUES (p_step || '.permission', r.state IS NULL AND r.n IS NOT DISTINCT FROM 1, coalesce(r.state || ' ' || r.msg, 'rows ' || r.n));
  SELECT * INTO w FROM pg_temp.run('service', pg_temp.upsert(p_name, p_who, p_version, false));
  INSERT INTO _rehearsal VALUES (p_step || '.stored', w.state IS NULL AND w.n IS NOT DISTINCT FROM 1
    AND (SELECT count(*) = 1 AND bool_and(version = p_version AND owner = p_who AND NOT is_versioned AND archived_at IS NULL) FROM storage.objects WHERE bucket_id = 'avatars' AND name = p_name) IS TRUE,
    coalesce(w.state || ' ' || w.msg, 'rows ' || w.n));
END
$f$;
CREATE FUNCTION pg_temp.chk(p_step text, p_ok boolean) RETURNS void LANGUAGE sql AS $f$ INSERT INTO _rehearsal VALUES (p_step, p_ok IS TRUE, NULL) $f$;

DO $rh$
DECLARE
  a uuid := gen_random_uuid();   -- the attacker
  b uuid := gen_random_uuid();   -- the victim: does nothing, shares no trip with a
  o uuid := gen_random_uuid();   -- an organiser
  c uuid := gen_random_uuid();   -- joins o's trip by link, then by code
  t1 uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); ta uuid := gen_random_uuid();
  v_code text; v_single text := upper(substr(md5(gen_random_uuid()::text), 1, 12));
  u uuid;
  own_avatar text; b_avatar text; own_id uuid;
  rls text := 'new row violates row-level security policy for table "objects"';
  ins text := 'insert into public.trip_participants(trip_id, user_id, role) values (%L, %L, ''participant'')';
  denied text := 'permission denied for table trip_participants';
  mk text := 'select public.create_trip_v2(%L::jsonb, null, %L::uuid)';
  trip jsonb := jsonb_build_object('name', 'rehearsal', 'location', 'x', 'start_date', current_date + 30, 'end_date', current_date + 31);
BEGIN
  FOREACH u IN ARRAY ARRAY[a, b, o, c] LOOP
    INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u, 'rehearsal-' || u::text || '@example.invalid', '{"full_name":"Re Hearsal","first_name":"Re"}');
  END LOOP;
  own_avatar := a::text || '/avatar.jpg';
  b_avatar := b::text || '/avatar.jpg';
  PERFORM pg_temp.chk('avatar.bucket_is_public_and_unversioned', (SELECT public AND versioning_status = 'DISABLED' FROM storage.buckets WHERE id = 'avatars'));
  PERFORM pg_temp.upload('setup.victim_uploads_a_picture', b, b_avatar, 'v-victim');

  -- ===== the attack =====
  PERFORM pg_temp.does('create_trip.attacker', a::text, 1, format(mk, trip, ta));
  PERFORM pg_temp.chk('create_trip.creator_is_organiser', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = ta AND user_id = a AND role = 'organizer' AND active));
  PERFORM pg_temp.refused('attack.direct_insert', a::text, '42501', denied, format(ins, ta, b));
  PERFORM pg_temp.refused('attack.upsert', a::text, '42501', denied, format(ins, ta, b) || ' on conflict (trip_id, user_id) do update set active = true');
  PERFORM pg_temp.refused('attack.signed_out_insert', 'anon', '42501', denied, format(ins, ta, b));
  PERFORM pg_temp.refused('attack.add_function', a::text, '42501', 'not_addable', format('select public.add_trip_participant(%L::uuid, %L::uuid)', ta, b));
  PERFORM pg_temp.refused('attack.move_own_row', a::text, 'P0001', '%keys are immutable%', format('update public.trip_participants set user_id = %L where trip_id = %L and user_id = %L', b, ta, a));
  PERFORM pg_temp.chk('attack.victim_is_on_no_trip', NOT EXISTS (SELECT 1 FROM public.trip_participants WHERE user_id = b));
  PERFORM pg_temp.does('attack.victim_profile_not_readable', a::text, 0, format('select email, payment_details from public.users where id = %L', b));

  -- ===== listing =====
  PERFORM pg_temp.does('avatar.other_folder_lists_nothing', a::text, 0, format('select name from storage.objects where bucket_id = ''avatars'' and (storage.foldername(name))[1] = %L', b));
  PERFORM pg_temp.does('avatar.signed_out_lists_nothing', 'anon', 0, 'select name from storage.objects where bucket_id = ''avatars''');
  PERFORM pg_temp.upload('avatar.upload_own', a, own_avatar, 'v-first');
  SELECT id INTO own_id FROM storage.objects WHERE bucket_id = 'avatars' AND name = own_avatar;
  PERFORM pg_temp.does('avatar.list_own', a::text, 1, format('select name from storage.objects where bucket_id = ''avatars'' and name like %L and archived_at is null', a::text || '/%'));
  PERFORM pg_temp.does('avatar.whole_bucket_shows_only_own', a::text, 1, 'select name from storage.objects where bucket_id = ''avatars''');
  -- the app's upload is an upsert, which needs INSERT, SELECT and UPDATE on the person's own row
  PERFORM pg_temp.upload('avatar.replace_own', a, own_avatar, 'v-second');
  PERFORM pg_temp.chk('avatar.replace_own.same_row', (SELECT id = own_id FROM storage.objects WHERE bucket_id = 'avatars' AND name = own_avatar));
  PERFORM pg_temp.refused('avatar.cannot_upload_into_another_folder', a::text, '42501', rls, pg_temp.upsert(b::text || '/other.jpg', a, 'v-intruder'));
  PERFORM pg_temp.refused('avatar.cannot_upsert_over_another', a::text, '42501', rls, pg_temp.upsert(b_avatar, a, 'v-intruder'));
  PERFORM pg_temp.refused('avatar.signed_out_cannot_upload', 'anon', '42501', rls, pg_temp.upsert(b_avatar, a, 'v-intruder'));
  PERFORM pg_temp.does('avatar.cannot_replace_another', a::text, 0, format('update storage.objects set updated_at = now() where bucket_id = ''avatars'' and name = %L', b_avatar));
  PERFORM set_config('storage.allow_delete_query', 'true', true);   -- the storage server sets it; the platform refuses a plain SQL delete without it
  PERFORM pg_temp.does('avatar.cannot_delete_another', a::text, 0, pg_temp.remove(b_avatar));
  PERFORM pg_temp.does('avatar.delete_own.permission', a::text, 1, pg_temp.remove(own_avatar), true);
  PERFORM pg_temp.does('avatar.delete_own.stored', 'service', 1, pg_temp.remove(own_avatar));
  PERFORM pg_temp.chk('avatar.delete_own.gone', NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'avatars' AND name = own_avatar));
  -- the app shows another person's picture by its public address, which does not pass through row security: it loads while these two hold
  PERFORM pg_temp.chk('avatar.bucket_is_still_public', (SELECT public FROM storage.buckets WHERE id = 'avatars'));
  PERFORM pg_temp.chk('avatar.another_persons_object_is_untouched', EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'avatars' AND name = b_avatar AND version = 'v-victim' AND owner = b));

  -- ===== what must keep working =====
  PERFORM pg_temp.does('create_trip.organiser', o::text, 1, format(mk, trip, t1));
  PERFORM pg_temp.does('create_trip.second', o::text, 1, format(mk, trip, t2));
  PERFORM pg_temp.does('invite.make_link', o::text, 1, format('select * from public.create_trip_invitation(%L)', t1));
  SELECT code INTO v_code FROM public.invitations WHERE trip_id = t1 ORDER BY created_at DESC LIMIT 1;
  PERFORM pg_temp.does('join.by_link', c::text, 1, format('select public.join_trip_via_link(%L)', v_code));
  PERFORM pg_temp.chk('join.by_link.stored', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = t1 AND user_id = c AND active));
  INSERT INTO public.invitations (trip_id, created_by, code) VALUES (t2, o, v_single);
  PERFORM pg_temp.does('join.by_single_use_code', b::text, 1, format('select public.redeem_invitation(%L)', v_single));
  PERFORM pg_temp.chk('join.by_single_use_code.stored', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = t2 AND user_id = b AND active));
  PERFORM pg_temp.does('add.organiser_adds_a_co_traveller', o::text, 1, format('select public.add_trip_participant(%L::uuid, %L::uuid)', t2, c));
  PERFORM pg_temp.chk('add.organiser_adds_a_co_traveller.stored', EXISTS (SELECT 1 FROM public.trip_participants WHERE trip_id = t2 AND user_id = c AND active));
  PERFORM pg_temp.does('reply.own', c::text, 1, format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', t1, c));
  PERFORM pg_temp.does('remove.by_organiser', o::text, 1, format('update public.trip_participants set active = false where trip_id = %L and user_id = %L', t2, c));
  PERFORM pg_temp.does('add_back.by_organiser', o::text, 1, format('update public.trip_participants set active = true where trip_id = %L and user_id = %L', t2, c));
  PERFORM pg_temp.does('leave.own', c::text, 1, format('select public.leave_trip(%L::uuid)', t1));
  PERFORM pg_temp.does('co_traveller.profile_readable', o::text, 1, format('select email from public.users where id = %L', c));

  PERFORM pg_temp.chk('grants.no_client_insert', NOT has_any_column_privilege('anon', 'public.trip_participants', 'INSERT') AND NOT has_any_column_privilege('authenticated', 'public.trip_participants', 'INSERT'));
  PERFORM pg_temp.chk('grants.service_role_still_inserts', has_table_privilege('service_role', 'public.trip_participants', 'INSERT'));
END
$rh$;

DO $rh$
DECLARE
  v_fail integer; v_all integer; v_json text;
BEGIN
  SELECT count(*) FILTER (WHERE ok IS NOT TRUE), count(*), json_agg(json_build_object('step', step, 'ok', ok, 'detail', detail) ORDER BY ok) INTO v_fail, v_all, v_json FROM _rehearsal;
  RAISE EXCEPTION 'REHEARSAL % (% steps, % failed) %', CASE WHEN v_fail = 0 AND v_all = 47 THEN 'PASS' ELSE 'FAIL' END, v_all, v_fail, v_json;
END
$rh$;
ROLLBACK;
