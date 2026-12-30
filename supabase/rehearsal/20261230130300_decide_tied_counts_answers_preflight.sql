-- PRE-FLIGHT of 20261230130300_decide_tied_counts_answers (read only; run after 20261230130000, before applying this). Expected: a = 'from 20261223090000' (after it: 'already applied').
SELECT 'a' AS check, CASE WHEN p.prosrc LIKE '%decide-answers:20261230130300%' THEN 'already applied' WHEN md5(p.prosrc) = 'ded1f8d4b5bf6b5b87e8b1b75c92b2a6' THEN 'from 20261223090000' ELSE 'UNEXPECTED ' || md5(p.prosrc) END AS version
FROM pg_proc p WHERE p.oid = 'public.decide_question(uuid,uuid,jsonb,jsonb)'::regprocedure;
