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
-- RELEASE GATE ("quiet"; the full check with the front end's own go-live time is in supabase/rehearsal/20261223160000_money_lockdown_preflight.sql): refuses to apply when
--   * part A is less than 7 days old; or
--   * any direct money write since part A came from a build that is not on the old-build list below (an empty build counts; the setting money_lockdown.old_builds, comma separated, adds OLD builds
--     only); or
--   * ANY build wrote directly in the last 72 hours (an old tab still in use: ask that person to reload). From 14 days after part A this one rule may be waived for the session with
--     SET money_lockdown.accept_old_tabs = 'on'; those tabs are then told to reload and lose only that one save.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261223160000_money_lockdown_rollback.sql (puts the direct writes and the old policies back).

DO $$
DECLARE
  v_missing text;
  v_since timestamptz;
  v_seen text;
  -- builds that still write directly: everything before the front end of part A. Never add the build that ships with part A or a later one.
  v_old text[] := ARRAY['trips-web/c877b364b374', 'trips-web/e8e8330d2b76', 'trips-web/d04d2b1f0ce9', 'trips-web/832f352f8604', 'trips-web/ee1cf9c57e59',
                        'trips-web/534f6aab9384', 'trips-web/6de02ad9e219', 'trips-web/b0063db60f7b', 'trips-web/6aa1038a0ace', 'trips-web/31026939564d', 'trips-web/13fb64af9125', 'trips-web/f755f5bc4588','trips-web/17efa9b0006d',
                        'trips-web/3727a7eb6bfd', 'trips-web/dd9532594d82', 'trips-web/e51d40361a7a']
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
    IF v_since IS NULL OR v_since > now() - interval '7 days' THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Part A has been live since % (UTC); wait until it, and the front end that uses it, have been live for at least 7 days.', coalesce(v_since::text, 'unknown');
    END IF;
    SELECT string_agg(format('%s %s %s x%s (last %s)', coalesce(w.build, '(no build)'), w.tbl, w.op, w.n, to_char(w.last AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')), '; ')
      INTO v_seen
      FROM (SELECT c.build, c.tbl, c.op, count(*) AS n, max(c.at) AS last FROM public.client_direct_writes c
             WHERE c.at > v_since AND coalesce(c.build, '') <> ALL (v_old)
             GROUP BY 1, 2, 3 ORDER BY 5 DESC LIMIT 20) w;
    IF v_seen IS NOT NULL THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. Direct money writes since part A from builds that are not on the old-build list: %. Find what wrote them; only if it is an OLD build, add it to money_lockdown.old_builds.', v_seen;
    END IF;
    IF EXISTS (SELECT 1 FROM public.client_direct_writes c WHERE c.at > now() - interval '72 hours')
       AND NOT (coalesce(current_setting('money_lockdown.accept_old_tabs', true), '') = 'on' AND v_since <= now() - interval '14 days') THEN
      RAISE EXCEPTION 'money lockdown: NOT APPLIED. An old tab wrote money directly in the last 72 hours. Ask that person to reload and wait; from 14 days after part A you may SET money_lockdown.accept_old_tabs = ''on''.';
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

NOTIFY pgrst, 'reload schema';
