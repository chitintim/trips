-- Read-only release gate for 20261223160000_money_lockdown.sql. Run the three queries before applying part B.
-- FIRST replace the time in query 1 and 2 with T0 = when the new front end went live (/version.json changed), for example '2027-01-05 18:00+00'.
-- "Quiet" means ALL of these:
--   a. T0 is at least 7 days ago, and no front-end release in the last 48 hours.
--   b. query 1: unknown_or_new = 0   (no direct money write since T0 from a build that is not on the old list; an empty build counts as a failure)
--   c. query 1: last_72h = 0         (no direct write from ANY build in the last 72 hours; if one old tab keeps writing, ask that person to reload. After 14 days go anyway.)
--   d. query 3: every function has calls above its count at T0 (if one is 0, do that action on the test trip first)

-- 1. GO when unknown_or_new = 0 and last_72h = 0
WITH t AS (SELECT timestamptz '2999-01-01 00:00+00' AS t0),   -- <T0>
old(b) AS (SELECT unnest(ARRAY['trips-web/c877b364b374', 'trips-web/e8e8330d2b76', 'trips-web/d04d2b1f0ce9', 'trips-web/832f352f8604', 'trips-web/ee1cf9c57e59', 'trips-web/534f6aab9384',
                              'trips-web/6de02ad9e219', 'trips-web/b0063db60f7b', 'trips-web/6aa1038a0ace', 'trips-web/31026939564d', 'trips-web/13fb64af9125', 'trips-web/f755f5bc4588','trips-web/17efa9b0006d',
                              'trips-web/3727a7eb6bfd', 'trips-web/dd9532594d82', 'trips-web/e51d40361a7a']))
SELECT count(*) FILTER (WHERE w.at > t.t0 AND (w.build IS NULL OR w.build NOT IN (SELECT b FROM old))) AS unknown_or_new,
       count(*) FILTER (WHERE w.at > now() - interval '72 hours') AS last_72h,
       max(w.at) AS last_direct_write,
       now() - t.t0 >= interval '7 days' AS front_end_7_days,
       substring(obj_description(to_regprocedure('public.delete_expense(uuid)'), 'pg_proc') FROM 'money rpcs since (\S+)') AS part_a_since
FROM t LEFT JOIN public.client_direct_writes w ON true GROUP BY t.t0;

-- 2. who wrote, only if query 1 is not zero
SELECT build, tbl, op, count(*) AS n, count(DISTINCT user_id) AS people, max(at) AS last
FROM public.client_direct_writes WHERE at > timestamptz '2999-01-01 00:00+00' GROUP BY 1, 2, 3 ORDER BY 6 DESC;   -- <T0>

-- 3. every money function used since T0. The counts are cumulative: note them once at T0 and compare.
SELECT f.n, coalesce(sum(s.calls), 0) AS calls
FROM unnest(ARRAY['save_expense', 'delete_expense', 'restore_expense', 'create_itemised_expense', 'reitemize_expense', 'ensure_claim_link',
                  'convert_to_plain_expense', 'record_payment', 'set_payment_status', 'dispute_payment', 'add_settlement_carryover']) f(n)
LEFT JOIN extensions.pg_stat_statements s ON s.query ILIKE '%"' || f.n || '"%' GROUP BY 1 ORDER BY 2;
