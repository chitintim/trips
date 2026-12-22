-- PROFILE EMAIL GUARD REHEARSAL (generated from supabase/rehearsal/rehearsal_profile_email_guard.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223145000_profile_email_guard.sql, makes one person inside the transaction (auth.users -> handle_new_user), tries to change their profile address
-- as that person, changes it the two legitimate ways, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223145000_profile_email_guard.sql) =====
@@MIGRATION@@
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  p uuid := gen_random_uuid();
  v_old text := 'rehearsal-' || p::text || '@example.invalid';
  v_now text; v_ok boolean; v_msg text; v_n integer;
BEGIN
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (p, v_old, '{"full_name":"Re Hearsal","first_name":"Re"}');
  SELECT email INTO v_now FROM public.users WHERE id = p;
  INSERT INTO _rehearsal VALUES ('signup.profile_has_the_address', v_now = v_old, NULL);

  PERFORM set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', p::text, true);

  v_ok := false; v_msg := 'it was allowed';
  BEGIN
    SET LOCAL ROLE authenticated;
    UPDATE public.users SET email = 'someone-else@example.invalid' WHERE id = p;
    RESET ROLE;
  EXCEPTION WHEN insufficient_privilege THEN
    v_ok := true; v_msg := left(SQLERRM, 100);
  END;
  RESET ROLE;
  INSERT INTO _rehearsal VALUES ('client.cannot_change_it', v_ok, v_msg);
  SELECT email INTO v_now FROM public.users WHERE id = p;
  INSERT INTO _rehearsal VALUES ('client.address_unchanged', v_now = v_old, NULL);

  SET LOCAL ROLE authenticated;
  UPDATE public.users SET full_name = 'Re Named', email = v_old, email_notifications_enabled = false WHERE id = p;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  INSERT INTO _rehearsal VALUES ('client.other_columns_still_saved', v_n = 1, NULL);

  -- a confirmed email change arrives from Auth (no person's token there)
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  UPDATE auth.users SET email = 'new-' || v_old WHERE id = p;
  SELECT email INTO v_now FROM public.users WHERE id = p;
  INSERT INTO _rehearsal VALUES ('auth.change_reaches_the_profile', v_now = 'new-' || v_old, NULL);

  SET LOCAL ROLE service_role;
  UPDATE public.users SET email = 'fixed-' || v_old WHERE id = p;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  INSERT INTO _rehearsal VALUES ('admin.correction_still_works', v_n = 1, NULL);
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
