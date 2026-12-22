-- PROFILE EMAIL GUARD REHEARSAL (generated from supabase/rehearsal/rehearsal_profile_email_guard.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223145000_profile_email_guard.sql, makes one person inside the transaction (auth.users -> handle_new_user), tries to change their profile address
-- as that person, changes it the two legitimate ways, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223145000_profile_email_guard.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A person cannot point their profile's email address at someone else.
--
-- WHAT WAS WRONG
--   public.users.email is what the app SENDS TO: every reminder, digest, waiting-list offer, payment notice and receipt notice. It is copied from the sign-in account
--   (handle_new_user at sign-up, handle_user_email_changed after a confirmed change), but the "Users can update own profile" policy covers the whole row and the role
--   holds table-wide UPDATE, so anyone signed in could write any address into their own row and have the app email it. No screen has ever written this column.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   A direct write of users.email by a signed-in (or signed-out) client is refused. Everything else about the profile is written as before. The sign-up trigger and the
--   email-change trigger (both SECURITY DEFINER) and the service role (the admin's "correct this address") are not affected.
--
-- A trigger, not a column privilege: revoking UPDATE (email) does nothing while the role holds table-wide UPDATE, and replacing that by a column list would silently
-- stop every column added later from being saved.
--
-- OLD SCREENS: nothing changes (they never send the column). DEPENDS ON: the live email-change trigger (checked below). RE-RUNNABLE.
-- ROLLBACK: supabase/rehearsal/20261223145000_profile_email_guard_rollback.sql.

DO $$
BEGIN
  IF to_regprocedure('public.handle_user_email_changed()') IS NULL OR to_regprocedure('public.handle_new_user()') IS NULL THEN
    RAISE EXCEPTION 'profile email guard: the sign-up and email-change functions are not here, so this is not the expected database';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (to_regprocedure('public.handle_user_email_changed()'), to_regprocedure('public.handle_new_user()')) AND NOT prosecdef) THEN
    RAISE EXCEPTION 'profile email guard: the sync functions are not SECURITY DEFINER, so the guard would stop them too';
  END IF;
END
$$;

-- NOT security definer: current_user tells a direct write by a client from the definer triggers and the service role.
CREATE OR REPLACE FUNCTION public.guard_profile_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'Your email address is changed from your profile''s "Change email", which sends a link to the new address.' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_profile_email() FROM PUBLIC, anon, authenticated;

-- every UPDATE (not UPDATE OF email): a BEFORE trigger that rewrote the column would otherwise slip past
DROP TRIGGER IF EXISTS zz_guard_profile_email ON public.users;
CREATE TRIGGER zz_guard_profile_email BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.guard_profile_email();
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
