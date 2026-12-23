-- Undoes 20261224190000_last_step_users_column_lockdown.sql: everything on a shared trip reads whole users rows again (what 20261224130000 left), old copies of the app work again,
-- and the addresses, free-text payment fields, settings and time zones are readable again by anybody who shares a trip.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL search_path = public;
GRANT SELECT ON TABLE public.users TO anon, authenticated;
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public._users_lockdown_backup') IS NULL THEN
    RETURN;
  END IF;
  FOR r IN SELECT b.* FROM public._users_lockdown_backup b
            WHERE EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = b.tablename AND p.policyname = b.policyname) LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I', r.policyname, r.tablename)
      || CASE WHEN r.qual IS NOT NULL THEN ' USING (' || r.qual || ')' ELSE '' END || CASE WHEN r.with_check IS NOT NULL THEN ' WITH CHECK (' || r.with_check || ')' ELSE '' END;
  END LOOP;
END
$$;
CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
BEGIN
  IF NOT public.is_active_user() THEN
    RETURN false;
  END IF;
  FOR r IN
    SELECT theirs.trip_id, EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = theirs.trip_id AND j.user_id = theirs.user_id) AS joined
      FROM public.trip_participants theirs
      JOIN public.trip_participants mine ON mine.trip_id = theirs.trip_id AND mine.user_id = auth.uid() AND mine.active
     WHERE theirs.user_id = p_other_user
     ORDER BY 2 DESC
  LOOP
    IF r.joined THEN
      RETURN true;
    END IF;
    IF EXISTS (SELECT 1 FROM public.trip_participants org
                WHERE org.trip_id = r.trip_id AND org.active AND org.role::text = 'organizer'
                  AND (public.is_admin(org.user_id) OR EXISTS (
                        SELECT 1 FROM public.trip_participants o2
                          JOIN public.trip_participants t2 ON t2.trip_id = o2.trip_id AND t2.user_id = p_other_user AND t2.active
                          JOIN public.trip_joins j2 ON j2.trip_id = t2.trip_id AND j2.user_id = t2.user_id AND j2.ended_at IS NULL
                         WHERE o2.user_id = org.user_id AND o2.active))) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END
$$;
DROP FUNCTION IF EXISTS public._caller_is_site_admin();
DROP TABLE IF EXISTS public._users_lockdown_backup;
NOTIFY pgrst, 'reload schema';
COMMIT;
