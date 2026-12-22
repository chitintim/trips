-- Read-only release gate for 20261223160000_money_lockdown.sql. Run it before applying part B (the migration refuses on the same conditions).
-- GO when: part_a_since is at least 24 hours ago (release rule: 7 days after the new front end), AND every row of direct_writes_7d has old_build = true or is older than 24 hours.
-- A row from the build that shipped with part A, or later, means a path was missed: do NOT apply; find it. Add the second release's build id to the list below (and to
-- money_lockdown.old_builds) if it is not there.
WITH old(build) AS (VALUES ('trips-web/c877b364b374'), ('trips-web/e8e8330d2b76'), ('trips-web/d04d2b1f0ce9'), ('trips-web/832f352f8604'), ('trips-web/ee1cf9c57e59'),
                           ('trips-web/534f6aab9384'), ('trips-web/6de02ad9e219'), ('trips-web/b0063db60f7b'), ('trips-web/6aa1038a0ace'), ('trips-web/31026939564d'), ('trips-web/13fb64af9125'), ('trips-web/f755f5bc4588'))
SELECT
  substring(obj_description(to_regprocedure('public.delete_expense(uuid)'), 'pg_proc') FROM 'money rpcs since (\S+)') AS part_a_since,
  (SELECT coalesce(jsonb_agg(w ORDER BY w.last DESC), '[]'::jsonb) FROM (
     SELECT c.build, c.tbl, c.op, count(*) AS n, max(c.at) AS last, (c.build IN (SELECT build FROM old) OR c.build LIKE 'supabase-js-web/%') AS old_build
       FROM public.client_direct_writes c WHERE c.at > now() - interval '7 days' GROUP BY c.build, c.tbl, c.op) w) AS direct_writes_7d;
