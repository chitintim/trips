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
