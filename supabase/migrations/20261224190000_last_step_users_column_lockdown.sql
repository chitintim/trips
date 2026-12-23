SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- THE LAST STEP of the fourth batch: a signed-in person can no longer read another person's email address, free-text payment field, site role, email settings or time zone from the
-- users table (review 122, B1). NOT PART OF THE BATCH'S APPLY. It needs its own yes from the owner, and may be applied only once:
--   * 20261224090000 to 20261224130000 are live, with their edge functions;
--   * the new front end, which no longer selects any of these columns (src/lib/queries/usersColumns.test.ts has an EMPTY list of exceptions), has been live long enough for old tabs to
--     have reloaded. Every screen of an older copy that reads the columns STOPS WORKING here (supabase/rehearsal/…_old_client_probe.sql lists them).
-- It refuses to run unless the same transaction says so:  SET LOCAL users_lockdown.owner_said_yes = 'on';
--
-- WHAT IT DOES
--   * authenticated may select only id, full_name, first_name, last_name, avatar_url, avatar_data and deleted_at of users; anon nothing. That is true of your own row too: your whole row
--     comes from get_my_profile(). The others come from get_trip_emails (organisers, site admins), get_payees (those who may pay) and list_users_for_admin (site admins).
--   * A person who has left or been removed is no longer readable through that trip at all; get_trip_people(trip) still gives their name and picture to the people on it.
--   * Some older row rules look the site role up in users with the CALLER'S rights: they now ask _caller_is_site_admin(). Their old text is kept for the rollback.
-- Works before and after the money lockdown (20261223160000).
-- REPLACES shares_trip_with(uuid) from 20261224130000 (md5 checked). ROLLBACK: supabase/rehearsal/20261224190000_last_step_users_column_lockdown_rollback.sql. RE-RUNNABLE.

DO $$
BEGIN
  IF coalesce(current_setting('users_lockdown.owner_said_yes', true), '') <> 'on' THEN
    RAISE EXCEPTION 'users column lockdown: this is the last step and needs its own approval (SET LOCAL users_lockdown.owner_said_yes = ''on''). Nothing was changed.';
  END IF;
  IF to_regclass('public.trip_joins') IS NULL OR to_regprocedure('public.get_my_profile()') IS NULL OR to_regprocedure('public.get_trip_emails(uuid)') IS NULL
     OR to_regprocedure('public.get_payees(uuid[])') IS NULL OR to_regprocedure('public.get_trip_people(uuid)') IS NULL OR to_regprocedure('public.list_users_for_admin()') IS NULL THEN
    RAISE EXCEPTION 'users column lockdown: apply 20261224130000 first';
  END IF;
  IF to_regclass('public._users_lockdown_backup') IS NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.shares_trip_with(uuid)')) IS DISTINCT FROM 'cd8a66e2b512792a6ad9bc3572f8023b' THEN
    RAISE EXCEPTION 'users column lockdown: shares_trip_with is not the version of 20261224130000; look at it before applying';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public._caller_is_site_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role::text = 'admin')
$$;
REVOKE ALL ON FUNCTION public._caller_is_site_admin() FROM PUBLIC;
-- anon too: several of these rules are written for PUBLIC, and the answer for nobody is simply false
GRANT EXECUTE ON FUNCTION public._caller_is_site_admin() TO anon, authenticated, service_role;

-- the rules as they were, for the rollback
CREATE TABLE IF NOT EXISTS public._users_lockdown_backup (tablename text, policyname text, qual text, with_check text, PRIMARY KEY (tablename, policyname));
ALTER TABLE public._users_lockdown_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public._users_lockdown_backup FROM PUBLIC, anon, authenticated;
SELECT public.attach_deleted_account_guards();

-- the same rules, with the site role read through the function. A rule that is not there (the money lockdown drops some) is left alone.
DO $$
DECLARE
  r record;
  p record;
  a constant text := 'public._caller_is_site_admin()';
  v_left text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('account_deletions', 'account_deletions_admin_read', a, NULL),
    ('client_errors', 'Admins can view client errors', a, NULL),
    ('invitation_attempts', 'Admins can view all invitation attempts', a, NULL),
    ('invitations', 'Admins can create invitations', NULL, a),
    ('invitations', 'Admins can delete invitations', a, NULL),
    ('invitations', 'Admins can read invitations', a, NULL),
    ('invitations', 'Admins can update invitations', a, NULL),
    ('expenses', 'Admins can delete any expense', a, NULL),
    ('expenses', 'Admins can update any expense', a, NULL),
    ('expense_splits', 'Admins can delete any expense splits', a, NULL),
    ('expense_splits', 'Admins can update any expense splits', a, NULL),
    ('expense_allocation_links', 'Link creator or admin can delete allocation links', '(auth.uid() = created_by) OR ' || a, NULL),
    ('expense_item_claims', 'Users can delete their own claims', '(auth.uid() = user_id) OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_item_claims.expense_id AND (e.paid_by = auth.uid() OR ' || a || '))', NULL),
    ('expense_line_items', 'Expense creator or admin can delete line items', 'EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = expense_line_items.expense_id AND (e.paid_by = auth.uid() OR ' || a || '))', NULL),
    ('expense_history', 'Trip members can read expense history', 'public.is_trip_participant(trip_id, (SELECT auth.uid())) OR ' || a, NULL),
    ('settlements', 'Creator, organizer or admin can delete settlement',
       '((created_by = auth.uid()) AND (status = ''suggested'') AND (created_at > (now() - interval ''24 hours''))) OR (public.is_trip_organizer(trip_id, auth.uid()) AND (status = ''suggested'')) OR ' || a, NULL),
    ('trip_participants', 'Organizers can update any confirmation status', 'public.is_trip_organizer(trip_id, auth.uid()) OR ' || a, NULL),
    ('trip_participants', 'Remove participants', a || ' OR (user_id = auth.uid()) OR public.is_trip_organizer(trip_id, auth.uid())', NULL),
    ('trip_participants', 'Update participant roles', a || ' OR public.is_trip_organizer(trip_id, auth.uid())', NULL),
    ('trip_participants', 'trip_participants_insert_policy', NULL, a || ' OR public.is_trip_organizer(trip_id, auth.uid())'),
    ('trip_participants', 'View trip participants', a || ' OR (user_id = auth.uid()) OR public.is_trip_participant(trip_id, auth.uid()) OR ((SELECT t.is_public FROM public.trips t WHERE t.id = trip_participants.trip_id) = true)', NULL),
    ('trips', 'Organizers can update confirmation settings', '(created_by = auth.uid()) OR public.is_trip_organizer(id, auth.uid()) OR ' || a, NULL),
    ('trips', 'Trip creators can update their trips', a || ' OR (auth.uid() = created_by)', NULL)
  ) AS x(t, p, u, c)
  LOOP
    SELECT qual, with_check INTO p FROM pg_policies WHERE schemaname = 'public' AND tablename = r.t AND policyname = r.p;
    CONTINUE WHEN NOT FOUND OR coalesce(p.qual, '') || coalesce(p.with_check, '') !~ '\musers\M';
    INSERT INTO public._users_lockdown_backup VALUES (r.t, r.p, p.qual, p.with_check) ON CONFLICT DO NOTHING;
    EXECUTE format('ALTER POLICY %I ON public.%I', r.p, r.t) || CASE WHEN r.u IS NOT NULL THEN ' USING (' || r.u || ')' ELSE '' END || CASE WHEN r.c IS NOT NULL THEN ' WITH CHECK (' || r.c || ')' ELSE '' END;
  END LOOP;
  -- a rule this file does not know would start failing for everybody: stop rather than find out
  SELECT string_agg(schemaname || '.' || tablename || ' "' || policyname || '"', ', ') INTO v_left FROM pg_policies
   WHERE NOT (schemaname = 'public' AND tablename = 'users') AND coalesce(qual, '') || coalesce(with_check, '') ~ '\musers\M';
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'users column lockdown: these rules still read users with the caller''s rights: %. Nothing was changed.', v_left;
  END IF;
END
$$;

-- through a trip, only the people who are on it now (the rule of 20261224130000 otherwise)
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
    SELECT theirs.trip_id, EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = theirs.trip_id AND j.user_id = theirs.user_id AND j.ended_at IS NULL) AS joined
      FROM public.trip_participants theirs
      JOIN public.trip_participants mine ON mine.trip_id = theirs.trip_id AND mine.user_id = auth.uid() AND mine.active
     WHERE theirs.user_id = p_other_user AND theirs.active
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

-- the columns
REVOKE SELECT ON TABLE public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, full_name, first_name, last_name, avatar_url, avatar_data, deleted_at) ON TABLE public.users TO authenticated;

NOTIFY pgrst, 'reload schema';
