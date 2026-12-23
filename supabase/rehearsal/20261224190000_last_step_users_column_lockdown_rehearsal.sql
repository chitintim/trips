-- LAST-STEP (users column lockdown) REHEARSAL (generated from supabase/rehearsal/rehearsal_users_lockdown.template.sql + the migration by scripts/build-rehearsal-users-lockdown.mjs; do not
-- edit this file by hand). ONE batch that applies 20261224190000_last_step_users_column_lockdown.sql, then as existing people (never named or printed) checks what a signed-in person can
-- still read and write, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK. Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No address or detail is printed; nothing is sent.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
SET LOCAL users_lockdown.owner_said_yes = 'on';   -- the rehearsal only: it rolls back

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
CREATE TEMP TABLE _rh_ctx (k text PRIMARY KEY, v text);
CREATE FUNCTION pg_temp.rh_rec(p_step text, p_ok boolean, p_detail text) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO _rehearsal VALUES (p_step, coalesce(p_ok, false), left(p_detail, 400))
$f$;
CREATE FUNCTION pg_temp.rh_ctx(p_k text) RETURNS text LANGUAGE sql STABLE AS $f$
  SELECT v FROM _rh_ctx WHERE k = p_k
$f$;
-- run ONE statement as a signed-in person (p_uid, role authenticated) or as anon (p_uid NULL, p_role anon); a select returns its single jsonb column, anything else just runs.
-- Never raises: {"ok":true,"r":<result>} or {"ok":false,"code":<sqlstate>,"hint":<hint>}
CREATE FUNCTION pg_temp.rh_call(p_uid uuid, p_role text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
  v_r jsonb; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN json_build_object('role', p_role)::text ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
  PERFORM set_config('request.jwt.claim.role', p_role, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF p_sql ~* '^\s*select' THEN EXECUTE p_sql INTO v_r; ELSE EXECUTE p_sql; END IF;
    RESET ROLE;
    RETURN jsonb_build_object('ok', true, 'r', v_r);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    RETURN jsonb_build_object('ok', false, 'code', SQLSTATE, 'hint', v_hint);
  END;
END
$f$;

-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261224190000_last_step_users_column_lockdown.sql) =====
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
-- ===== END MIGRATION =====

-- ===== the people: four EXISTING users who are on no trip. O organises; G is going; R was removed; X stays off the trip =====
DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  v_ids uuid[]; v_n integer;
BEGIN
  BEGIN
    SELECT count(*) INTO v_n FROM public.notifications;
    INSERT INTO _rh_ctx VALUES ('notif0', v_n::text);
    SELECT array_agg(x.id) INTO v_ids FROM (SELECT u.id FROM public.users u WHERE u.deleted_at IS NULL AND u.role::text <> 'admin' AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.user_id = u.id) ORDER BY u.id LIMIT 4) x;
    IF coalesce(array_length(v_ids, 1), 0) < 4 THEN
      PERFORM pg_temp.rh_rec('setup.people', false, format('need 4 existing users who are on no trip and are not site admins; found %s', coalesce(array_length(v_ids, 1), 0)));
      RETURN;
    END IF;
    UPDATE public.trips SET archived_at = NULL, confirmation_enabled = true, capacity_limit = NULL, confirmation_deadline = NULL, status = 'gathering_interest',
      start_date = current_date + 30, end_date = current_date + 33 WHERE id = v_trip;
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_ids[1], 'organizer'), (v_trip, v_ids[2], 'participant'), (v_trip, v_ids[3], 'participant');
    PERFORM pg_temp.rh_call(v_ids[1], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[1]));
    PERFORM pg_temp.rh_call(v_ids[2], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[2]));
    PERFORM pg_temp.rh_call(v_ids[3], 'authenticated', format('update public.trip_participants set confirmation_status = ''confirmed'' where trip_id = %L and user_id = %L', v_trip, v_ids[3]));
    UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = v_ids[3];
    INSERT INTO _rh_ctx VALUES ('trip', v_trip::text), ('o', v_ids[1]::text), ('g', v_ids[2]::text), ('r', v_ids[3]::text), ('x', v_ids[4]::text);
    PERFORM pg_temp.rh_rec('setup.people', true, 'three people added to the test trip inside the transaction, one of them removed again');
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rh_rec('setup.people', false, 'ERROR ' || SQLSTATE || ' ' || left(SQLERRM, 80));
  END;
END
$rh$;

DO $rh$
DECLARE
  v_trip uuid := pg_temp.rh_ctx('trip')::uuid; v_o uuid := pg_temp.rh_ctx('o')::uuid; v_g uuid := pg_temp.rh_ctx('g')::uuid; v_r uuid := pg_temp.rh_ctx('r')::uuid; v_x uuid := pg_temp.rh_ctx('x')::uuid;
  v_q jsonb; v_c text;
BEGIN
  IF v_o IS NULL THEN RETURN; END IF;
  BEGIN
    PERFORM pg_temp.rh_rec('1a.private_columns_closed', NOT EXISTS (SELECT 1 FROM unnest(ARRAY['email', 'payment_details', 'role', 'email_notifications_enabled', 'personal_emails_enabled', 'time_zone', 'time_zone_manual']) c
        WHERE has_column_privilege('authenticated', 'public.users', c, 'SELECT') OR has_column_privilege('anon', 'public.users', c, 'SELECT')), 'no client role selects them');
    PERFORM pg_temp.rh_rec('1b.names_open', (SELECT bool_and(has_column_privilege('authenticated', 'public.users', c, 'SELECT')) FROM unnest(ARRAY['id', 'full_name', 'first_name', 'last_name', 'avatar_url', 'avatar_data', 'deleted_at']) c), 'names and pictures');
    PERFORM pg_temp.rh_rec('1c.no_rule_reads_users', NOT EXISTS (SELECT 1 FROM pg_policies WHERE NOT (schemaname = 'public' AND tablename = 'users') AND coalesce(qual, '') || coalesce(with_check, '') ~ '\musers\M'), 'site role through the function');
    FOR v_c IN SELECT unnest(ARRAY['*', 'email', 'payment_details', 'role', 'time_zone', 'email_notifications_enabled']) LOOP
      v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(x) from (select %s from public.users where id = %L) x', v_c, v_o));
      PERFORM pg_temp.rh_rec('2a.refused.' || v_c, NOT (v_q ->> 'ok')::boolean AND v_q ->> 'code' = '42501', coalesce(v_q ->> 'code', 'it was read'));
    END LOOP;
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from (select id, full_name, first_name, avatar_url, avatar_data from public.users where id = %L) x', v_o));
    PERFORM pg_temp.rh_rec('2b.name_of_a_trip_mate', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from (select id from public.users where id = %L) x', v_r));
    PERFORM pg_temp.rh_rec('2c.removed_row_gone', v_q #>> '{r}' = '0', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.get_trip_people(%L) where user_id = %L and not on_trip', v_trip, v_r));
    PERFORM pg_temp.rh_rec('2d.removed_still_named', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_x, 'authenticated', format('select to_jsonb(count(*)) from (select id from public.users where id = %L) x', v_o));
    PERFORM pg_temp.rh_rec('2e.stranger', v_q #>> '{r}' = '0', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', 'select to_jsonb(p.id) from public.get_my_profile() p where p.email is not null');
    PERFORM pg_temp.rh_rec('3a.own_row_whole', v_q #>> '{r}' = v_g::text, coalesce(v_q ->> 'code', 'ok'));
    v_q := pg_temp.rh_call(v_o, 'authenticated', format('select to_jsonb(count(*)) from public.get_trip_emails(%L)', v_trip));
    PERFORM pg_temp.rh_rec('3b.organiser_addresses', (v_q ->> 'ok')::boolean AND (v_q #>> '{r}')::integer >= 2, coalesce(v_q ->> 'hint', v_q ->> 'code', v_q #>> '{r}'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.get_payees(ARRAY[%L]::uuid[])', v_o));
    PERFORM pg_temp.rh_rec('3c.payee', v_q #>> '{r}' = '1', coalesce(v_q ->> 'code', v_q #>> '{r}'));
    FOR v_c IN SELECT unnest(ARRAY[
        format('update public.users set first_name = ''Probe'' where id = %L', v_g), format('update public.users set payment_details = ''{"note":"probe"}''::jsonb where id = %L', v_g),
        format('update public.users set email_notifications_enabled = true where id = %L', v_g), format('update public.trips set name = name where id = %L', v_trip),
        format('update public.trip_participants set reminders_muted = reminders_muted where trip_id = %L', v_trip)]) LOOP
      v_q := pg_temp.rh_call(CASE WHEN v_c LIKE '%public.users%' THEN v_g ELSE v_o END, 'authenticated', v_c);
      PERFORM pg_temp.rh_rec('4a.write.' || left(v_c, 45), (v_q ->> 'ok')::boolean, coalesce(v_q ->> 'code', 'ok'));
    END LOOP;
    v_q := pg_temp.rh_call(v_g, 'authenticated', 'select public.my_dashboard()');
    PERFORM pg_temp.rh_rec('4b.dashboard', (v_q ->> 'ok')::boolean, coalesce(v_q ->> 'code', 'ok'));
    v_q := pg_temp.rh_call(v_g, 'authenticated', format('select to_jsonb(count(*)) from public.trip_participants where trip_id = %L', v_trip));
    PERFORM pg_temp.rh_rec('4c.people_list', (v_q ->> 'ok')::boolean AND (v_q #>> '{r}')::integer >= 2, coalesce(v_q ->> 'code', v_q #>> '{r}'));
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_temp.rh_rec('flows', false, 'ERROR ' || SQLSTATE || ' ' || left(SQLERRM, 100));
  END;
END
$rh$;

-- ===== side effects: nothing was sent =========================================================================================================================
DO $rh$
DECLARE
  v_n integer;
BEGIN
  IF pg_temp.rh_ctx('notif0') IS NULL THEN PERFORM pg_temp.rh_rec('side_effects.no_notifications', false, 'no baseline (setup did not run)'); RETURN; END IF;
  SELECT count(*) INTO v_n FROM public.notifications;
  PERFORM pg_temp.rh_rec('side_effects.no_notifications', v_n = pg_temp.rh_ctx('notif0')::integer, format('notifications before=%s now=%s (the database never sends mail)', pg_temp.rh_ctx('notif0'), v_n));
END
$rh$;

-- ===== FINAL: report through the error message (this also rolls everything back) ===============================================================================
DO $rh$
DECLARE
  v_all boolean; v_json text; v_failed integer; v_total integer;
BEGIN
  SELECT coalesce(bool_and(ok), false), count(*) FILTER (WHERE NOT ok), count(*) INTO v_all, v_failed, v_total FROM _rehearsal;
  SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, 160)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal;
  IF length(v_json) > 6000 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, CASE WHEN ok THEN 0 ELSE 90 END)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal;
  END IF;
  IF length(v_json) > 6000 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('step', step, 'ok', ok, 'detail', left(detail, 90)) ORDER BY ok, ctid), '[]'::jsonb)::text INTO v_json FROM _rehearsal WHERE NOT ok;
    v_json := left(v_json, 5800) || ' (only failing steps shown)';
  END IF;
  RAISE EXCEPTION '%', 'REHEARSAL ' || CASE WHEN v_all THEN 'PASS' ELSE 'FAIL' END || ' (' || v_total || ' steps, ' || v_failed || ' failed) ' || v_json;
END
$rh$;
ROLLBACK;
