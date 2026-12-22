-- REMOVED-MEMBER POLICIES REHEARSAL (generated from supabase/rehearsal/rehearsal_removed_member_policies.template.sql by scripts/build-rehearsal.mjs; do not edit the generated file by hand).
-- ONE batch that applies 20261223140000_removed_member_policies.sql, adds three people to the private planning test trip (an organiser, a declined person, a removed one; EXISTING users chosen
-- by query, inside the transaction, no name or id printed), tries comments, choices, options and a receipt file as each, then ENDS WITH AN ERROR so that EVERYTHING ROLLS BACK.
-- Result: "REHEARSAL PASS [...]" or "REHEARSAL FAIL [...]". No email, no HTTP call, nothing left behind.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

CREATE TEMP TABLE _rehearsal (step text, ok boolean, detail text);
CREATE TEMP TABLE _rh_ctx (k text PRIMARY KEY, v text);
CREATE FUNCTION pg_temp.rh_rec(p_step text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO _rehearsal VALUES (p_step, coalesce(p_ok, false), left(p_detail, 160))
$f$;
CREATE FUNCTION pg_temp.u(p_k text) RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT v::uuid FROM _rh_ctx WHERE k = p_k $f$;
-- one statement as a person (role authenticated) or the service role (p_uid NULL, p_role service_role). Never raises: {"ok","r"} or {"ok":false,"code","hint","msg"}
CREATE FUNCTION pg_temp.rh_call(p_uid uuid, p_sql text, p_role text DEFAULT 'authenticated') RETURNS jsonb LANGUAGE plpgsql AS $f$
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
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', '', true);
    RETURN jsonb_build_object('ok', true, 'r', v_r);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true); PERFORM set_config('request.jwt.claim.sub', '', true); PERFORM set_config('request.jwt.claim.role', '', true);
    RETURN jsonb_build_object('ok', false, 'code', SQLSTATE, 'hint', v_hint, 'msg', left(SQLERRM, 100));
  END;
END
$f$;
-- expect success / expect a refusal with this hint
CREATE FUNCTION pg_temp.good(p_step text, p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN PERFORM pg_temp.rh_rec(p_step, (p ->> 'ok')::boolean, p::text); RETURN p -> 'r'; END $f$;
CREATE FUNCTION pg_temp.bad(p_step text, p jsonb, p_hint text) RETURNS void LANGUAGE sql AS $f$
  SELECT pg_temp.rh_rec(p_step, NOT (p ->> 'ok')::boolean AND CASE WHEN p_hint IS NULL THEN p ->> 'code' = '42501' ELSE p ->> 'hint' = p_hint END, p::text)
$f$;
-- ===== BEGIN MIGRATION (verbatim copy of supabase/migrations/20261223140000_removed_member_policies.sql) =====
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A person taken off a trip loses the rest of it too (split out of the money lockdown, 20261223160000, because none of it is money and it needs no waiting).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   Comments, options, questions, choices, their own votes and reactions, and the trip's receipt files are for people who are ON the trip: somebody removed (or who left) can no longer
--   read or change them. A member on the trip, whatever their reply, sees no difference. Questions and options are changed by an active organiser, or by the trip's creator unless taken off.
--
-- OLD SCREENS: nothing to reload. Only somebody no longer on a trip notices, and they see it empty.
-- DEPENDS ON: live policy names (checked below). Nothing else in this release: it may go before or without the money functions and the money lockdown.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261223140000_removed_member_policies_rollback.sql.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(x.t || ': ' || x.p, ', ') INTO v_missing
  FROM (VALUES
    ('public', 'planning_sections', 'Users can view planning sections for their trips'),
    ('public', 'planning_sections', 'Trip organizers can create planning sections'),
    ('public', 'planning_sections', 'Trip organizers can update planning sections'),
    ('public', 'planning_sections', 'Trip organizers can delete planning sections'),
    ('public', 'options', 'Users can view options for their trips'),
    ('public', 'options', 'Trip organizers can create options'),
    ('public', 'options', 'Trip organizers can update options'),
    ('public', 'options', 'Trip organizers can delete options'),
    ('public', 'comments', 'Users can view comments for their trips'),
    ('public', 'comments', 'Users can create comments on their trips'),
    ('public', 'comments', 'Users can update their own comments'),
    ('public', 'comments', 'Users can delete their own comments'),
    ('public', 'selections', 'Users can view selections for their trips'),
    ('public', 'selections', 'Users can create their own selections'),
    ('public', 'selections', 'Users can update their own selections'),
    ('public', 'selections', 'Users can delete their own selections'),
    ('public', 'option_votes', 'Participants can delete their own vote'),
    ('public', 'reactions', 'Users can delete their own reactions'),
    ('storage', 'objects', 'Users can read receipts for their trips'),
    ('storage', 'objects', 'Users can delete their own receipts')
  ) AS x(s, t, p)
  WHERE NOT EXISTS (SELECT 1 FROM pg_policies q WHERE q.schemaname = x.s AND q.tablename = x.t AND q.policyname = x.p);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'removed-member policies: these policies are not here, so this is not the expected database: %', v_missing;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The older inline policies: active members only (DB-04)
-- ---------------------------------------------------------------------------------------------------------------------
-- May this person change the trip's questions and options? An active organiser, or the trip's creator unless taken off the trip (the policies' old rule, narrowed).
CREATE OR REPLACE FUNCTION public._can_edit_plan(p_trip_id uuid, p_uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_trip_organizer(p_trip_id, p_uid)
      OR (EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_uid) AND NOT (EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_uid AND tp.active IS FALSE)
                  AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_uid AND u.role::text = 'admin')))
$$;
REVOKE ALL ON FUNCTION public._can_edit_plan(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_edit_plan(uuid, uuid) TO authenticated, service_role;

-- a receipt file that an expense of a trip uses, where this person is no longer an active member (the storage delete policy; definer because they cannot read the expense)
CREATE OR REPLACE FUNCTION public._receipt_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = p_name AND NOT public.is_trip_participant(e.trip_id, auth.uid()))
$$;
REVOKE ALL ON FUNCTION public._receipt_file_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._receipt_file_locked(text) TO authenticated, service_role;

ALTER POLICY "Users can view planning sections for their trips" ON public.planning_sections
  USING (public.is_trip_participant(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can create planning sections" ON public.planning_sections WITH CHECK (public._can_edit_plan(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can update planning sections" ON public.planning_sections USING (public._can_edit_plan(trip_id, auth.uid()));
ALTER POLICY "Trip organizers can delete planning sections" ON public.planning_sections USING (public._can_edit_plan(trip_id, auth.uid()));

ALTER POLICY "Users can view options for their trips" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can create options" ON public.options
  WITH CHECK (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can update options" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));
ALTER POLICY "Trip organizers can delete options" ON public.options
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = options.section_id AND public._can_edit_plan(ps.trip_id, auth.uid())));

ALTER POLICY "Users can view comments for their trips" ON public.comments
  USING (EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can create comments on their trips" ON public.comments
  WITH CHECK (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));
-- own rows: the SELECT policy above already hides them from a removed person; these say the same for the write itself
ALTER POLICY "Users can update their own comments" ON public.comments
  USING (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));
ALTER POLICY "Users can delete their own comments" ON public.comments
  USING (auth.uid() = user_id AND (
         EXISTS (SELECT 1 FROM public.planning_sections ps WHERE ps.id = comments.section_id AND public.is_trip_participant(ps.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = comments.option_id AND public.is_trip_participant(ps.trip_id, auth.uid()))));

ALTER POLICY "Users can view selections for their trips" ON public.selections
  USING (EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can create their own selections" ON public.selections
  WITH CHECK (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can update their own selections" ON public.selections
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own selections" ON public.selections
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = selections.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));

ALTER POLICY "Participants can delete their own vote" ON public.option_votes
  USING (auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.options o JOIN public.planning_sections ps ON ps.id = o.section_id WHERE o.id = option_votes.option_id AND public.is_trip_participant(ps.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own reactions" ON public.reactions
  USING (auth.uid() = user_id AND public.is_trip_participant(trip_id, auth.uid()));

ALTER POLICY "Users can read receipts for their trips" ON storage.objects
  USING (bucket_id = 'receipts' AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = objects.name AND public.is_trip_participant(e.trip_id, auth.uid())));
ALTER POLICY "Users can delete their own receipts" ON storage.objects
  USING (bucket_id = 'receipts' AND (storage.foldername(name))[1] = auth.uid()::text AND NOT public._receipt_file_locked(name));

NOTIFY pgrst, 'reload schema';
-- ===== END MIGRATION =====

DO $rh$
DECLARE
  v_trip constant uuid := '17c173d4-4200-461c-bd1c-c34d995e2210';
  v_ids uuid[]; i integer;
BEGIN
  SELECT array_agg(x.id) INTO v_ids FROM (SELECT u.id FROM public.users u WHERE u.role::text <> 'admin'
      AND NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_trip AND tp.user_id = u.id) ORDER BY u.id LIMIT 4) x;
  IF coalesce(cardinality(v_ids), 0) < 4 THEN
    RAISE EXCEPTION 'REHEARSAL FAIL [setup: need 4 users who are not on the test trip]';
  END IF;
  INSERT INTO _rh_ctx VALUES ('trip', v_trip::text), ('o', v_ids[1]::text), ('b', v_ids[2]::text), ('d', v_ids[3]::text), ('r', v_ids[4]::text);
  FOR i IN 1..4 LOOP
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_trip, v_ids[i], (CASE WHEN i = 1 THEN 'organizer' ELSE 'participant' END)::public.participant_role);
  END LOOP;
  UPDATE public.trip_participants SET confirmation_status = 'declined' WHERE trip_id = v_trip AND user_id = v_ids[3];
  UPDATE public.trip_participants SET active = false WHERE trip_id = v_trip AND user_id = v_ids[4];
  PERFORM pg_temp.rh_rec('setup', true);
END
$rh$;

DO $rh$
DECLARE
  t uuid := pg_temp.u('trip'); o uuid := pg_temp.u('o'); b uuid := pg_temp.u('b'); d uuid := pg_temp.u('d'); r uuid := pg_temp.u('r');
  j jsonb; v_s uuid; v_o uuid;
BEGIN
  -- questions, options, comments, choices: active people only
  v_s := gen_random_uuid(); v_o := gen_random_uuid();
  PERFORM pg_temp.good('plan.organiser_question', pg_temp.rh_call(o, format('insert into public.planning_sections (id, trip_id, title, section_type) values (%L, %L, %L, %L)', v_s, t, 'Rehearsal question', 'activities')));
  PERFORM pg_temp.good('plan.organiser_option', pg_temp.rh_call(o, format('insert into public.options (id, section_id, title) values (%L, %L, %L)', v_o, v_s, 'Rehearsal option')));
  PERFORM pg_temp.good('plan.declined_comment', pg_temp.rh_call(d, format('insert into public.comments (user_id, option_id, content) values (%L, %L, %L)', d, v_o, 'ok')));
  PERFORM pg_temp.good('plan.member_choice', pg_temp.rh_call(b, format('insert into public.selections (user_id, option_id) values (%L, %L)', b, v_o)));
  PERFORM pg_temp.bad('plan.removed_comment', pg_temp.rh_call(r, format('insert into public.comments (user_id, option_id, content) values (%L, %L, %L)', r, v_o, 'no')), NULL);
  PERFORM pg_temp.bad('plan.removed_choice', pg_temp.rh_call(r, format('insert into public.selections (user_id, option_id) values (%L, %L)', r, v_o)), NULL);
  PERFORM pg_temp.bad('plan.member_cannot_add_option', pg_temp.rh_call(b, format('insert into public.options (section_id, title) values (%L, %L)', v_s, 'no')), NULL);
  j := pg_temp.good('plan.removed_read', pg_temp.rh_call(r, format('select to_jsonb(count(*)) from public.options where id = %L', v_o)));
  PERFORM pg_temp.rh_rec('plan.removed_sees_none', (j #>> '{}')::int = 0);
  -- receipt files
  INSERT INTO public.expenses (trip_id, paid_by, amount, currency, description, receipt_url) VALUES (t, o, 5, 'GBP', 'rehearsal receipt', r::text || '/rehearsal.jpg');
  INSERT INTO storage.objects (bucket_id, name) VALUES ('receipts', r::text || '/rehearsal.jpg');
  j := pg_temp.good('file.member_read', pg_temp.rh_call(b, format('select to_jsonb(count(*)) from storage.objects where name = %L', r::text || '/rehearsal.jpg')));
  PERFORM pg_temp.rh_rec('file.member_sees', (j #>> '{}')::int = 1);
  PERFORM pg_temp.rh_rec('file.removed_locked', (pg_temp.rh_call(r, format('select to_jsonb(public._receipt_file_locked(%L))', r::text || '/rehearsal.jpg')) ->> 'r')::boolean);
EXCEPTION WHEN OTHERS THEN
  PERFORM pg_temp.rh_rec('policies', false, SQLSTATE || ' ' || SQLERRM);
END
$rh$;

DO $rh$
DECLARE
  v_n integer; v_bad integer; v_text text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE NOT ok) INTO v_n, v_bad FROM _rehearsal;
  SELECT string_agg(step || ': ' || coalesce(detail, ''), ' | ') INTO v_text FROM (SELECT step, detail FROM _rehearsal WHERE NOT ok LIMIT 20) f;
  RAISE EXCEPTION 'REHEARSAL % [% steps, % failed]%', CASE WHEN v_bad = 0 AND v_n >= 13 THEN 'PASS' ELSE 'FAIL' END, v_n, v_bad, coalesce(' ' || left(v_text, 3500), '');
END
$rh$;
ROLLBACK;
