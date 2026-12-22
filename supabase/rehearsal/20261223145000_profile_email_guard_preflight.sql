-- Read-only pre-flight for 20261223145000_profile_email_guard.sql. Expect: sync_functions = 2 (both SECURITY DEFINER), new_functions = 0 (first apply), mismatch = 0.
-- A mismatch above 0 means a profile already holds another address than its sign-in: look at it before applying (the guard does not correct it).
SELECT
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('handle_new_user', 'handle_user_email_changed') AND prosecdef) AS sync_functions,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'guard_profile_email') AS new_functions,
  (SELECT count(*) FROM public.users u JOIN auth.users a ON a.id = u.id WHERE lower(u.email) IS DISTINCT FROM lower(a.email)) AS mismatch;
