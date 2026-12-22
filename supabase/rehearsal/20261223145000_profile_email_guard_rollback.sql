-- ROLLBACK of 20261223145000_profile_email_guard.sql. A person can again write any address into their own profile. Re-runnable.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS zz_guard_profile_email ON public.users;
DROP FUNCTION IF EXISTS public.guard_profile_email();
COMMIT;
