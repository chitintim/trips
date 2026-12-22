SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Money lockdown, PART B (work package T7 / W3-C). APPLY LATE: only after part A (20261223150000_money_rpcs.sql) is live, the front end that calls its functions is live, and
-- client_direct_writes has been quiet for current builds (release rule: at least 7 days after the front end; the guard below refuses under 24 hours).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   1. Signed-in people (and anon) can no longer insert, update or delete expenses, expense_splits, expense_line_items, expense_item_claims, expense_allocation_links, settlements
--      or settlement_carryovers directly. Money changes only through the database's functions. An old browser tab gets "This copy of the app is out of date. Reload the page,
--      then try again." (hint 'reload', which the second-release app already shows). Reading is unchanged.
--      Two layers: the write policies are dropped, and a statement trigger refuses with that message (the table grants stay, so the message is ours and not "permission denied").
--      The service role, the database's own functions and cascades (deleting a trip) are not affected.
--   2. A person taken off a trip loses the rest of it too: comments, options, questions, choices, their own votes and reactions, and receipt files.
--
-- RELEASE GATE: refuses to apply when a direct money write was logged in the last 24 hours by any build that is not on the list of old builds below (or in the
--   setting money_lockdown.old_builds, comma separated: add the second release's build id there, or any old build seen), and when part A is less than 24 hours old.
--   Read-only check before applying: supabase/rehearsal/20261223160000_money_lockdown_preflight.sql.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261223160000_money_lockdown_rollback.sql (puts the direct writes and the old policies back).

DO $$
DECLARE
  v_missing text;
  v_since timestamptz;
  v_seen text;
  -- builds that still write directly: everything before the front end of part A. Never add the build that ships with part A or a later one.
  v_old text[] := ARRAY['trips-web/c877b364b374', 'trips-web/e8e8330d2b76', 'trips-web/d04d2b1f0ce9', 'trips-web/832f352f8604', 'trips-web/ee1cf9c57e59',
                        'trips-web/534f6aab9384', 'trips-web/6de02ad9e219', 'trips-web/b0063db60f7b', 'trips-web/6aa1038a0ace', 'trips-web/31026939564d', 'trips-web/13fb64af9125', 'trips-web/f755f5bc4588']
                  || coalesce(string_to_array(replace(nullif(current_setting('money_lockdown.old_builds', true), ''), ' ', ''), ','), ARRAY[]::text[]);
BEGIN
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY[
      'public.create_itemised_expense(jsonb,jsonb,text,uuid)', 'public.ensure_claim_link(uuid,text)', 'public.convert_to_plain_expense(uuid,jsonb,jsonb,timestamptz)',
      'public.delete_expense(uuid)', 'public.set_payment_status(uuid,text,text,jsonb)', 'public.dispute_payment(uuid)',
      'public.add_settlement_carryover(uuid,uuid,uuid,uuid,numeric,text)', 'public._removed_from_trip(uuid,uuid)']) AS s WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL
     OR (SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_count_direct_expenses', 'trg_count_direct_claim_links', 'trg_count_direct_settlements', 'trg_count_direct_carryovers') AND NOT tgisinternal) <> 4 THEN
    RAISE EXCEPTION 'money lockdown: apply 20261223150000_money_rpcs.sql first (and release the front end that uses it). Missing: %', coalesce(v_missing, 'the direct-write counting triggers');
  END IF;

  IF coalesce(current_setting('money_lockdown.rehearsal', true), '') <> 'on' THEN
    v_since := (substring(obj_description('public.delete_expense(uuid)'::regprocedure, 'pg_proc') FROM 'money rpcs since (\S+)'))::timestamptz;
    IF v_since IS NULL OR v_since > now() - interval '24 hours' THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Part A has been live since % (UTC); wait until it, and the front end that uses it, have been live for at least 24 hours (better 7 days).', coalesce(v_since::text, 'unknown');
    END IF;
    SELECT string_agg(format('%s %s %s x%s (last %s)', coalesce(w.build, '(no build)'), w.tbl, w.op, w.n, to_char(w.last AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')), '; ')
      INTO v_seen
      FROM (SELECT c.build, c.tbl, c.op, count(*) AS n, max(c.at) AS last FROM public.client_direct_writes c
             WHERE c.at > now() - interval '24 hours' AND coalesce(c.build, '') <> ALL (v_old) AND coalesce(c.build, '') NOT LIKE 'supabase-js-web/%'
             GROUP BY 1, 2, 3 ORDER BY 5 DESC LIMIT 20) w;
    IF v_seen IS NOT NULL THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Direct money writes in the last 24 hours from builds that are not on the old-build list: %. Find what wrote them; only if it is an OLD build, add it to money_lockdown.old_builds.', v_seen;
    END IF;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. No direct money writes
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refuse_direct_money_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- INVOKER on purpose: inside a definer function, a cascade or the service role current_user is not a client role
  IF current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'This copy of the app is out of date. Reload the page, then try again.' USING ERRCODE = 'P0001', HINT = 'reload';
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.refuse_direct_money_write() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  t text;
  p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['expenses', 'expense_splits', 'expense_line_items', 'expense_item_claims', 'expense_allocation_links', 'settlements', 'settlement_carryovers'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS a_money_lockdown ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_money_lockdown BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_direct_money_write()', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND cmd <> 'SELECT' LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON public.%I FROM anon, authenticated', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM anon', t);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The older inline policies: active members only (DB-04)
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
      OR (EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id AND t.created_by = p_uid) AND NOT public._removed_from_trip(p_trip_id, p_uid))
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
