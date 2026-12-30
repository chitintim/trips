-- PRE-FLIGHT of 20261230130000_question_quorum_asked (read only; run before applying). Expected before the release:
--   a: version = 'from 20261222110000' (after it: 'already applied'; anything else: stop and inspect)
--   b: no rows
--   c: a count only: open questions whose answer-by time passed in the last 48 hours. They keep the old rule.
SELECT 'a' AS check, CASE WHEN p.prosrc LIKE '%quorum-asked:20261230130000%' THEN 'already applied' WHEN md5(p.prosrc) = '079bee5561ca2152767df500d8f8b44f' THEN 'from 20261222110000' ELSE 'UNEXPECTED ' || md5(p.prosrc) END AS version
FROM pg_proc p WHERE p.oid = 'public.auto_decide_question(uuid)'::regprocedure;

SELECT x.t || '.' || x.c AS b_missing_column
FROM (VALUES ('trips', 'confirmation_enabled'), ('trips', 'time_zone'), ('question_passes', 'kind')) AS x(t, c)
WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);

SELECT count(*) AS c_recently_due_open_questions FROM public.planning_sections ps
WHERE ps.status <> 'completed' AND ps.vote_deadline BETWEEN now() - interval '48 hours' AND now();
