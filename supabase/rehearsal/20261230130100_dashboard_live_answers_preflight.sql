-- PRE-FLIGHT of 20261230130100_dashboard_live_answers (read only; run before applying). Expected before the release: a = 'from 20261224090000' (after it: 'already applied').
SELECT 'a' AS check, CASE WHEN p.prosrc LIKE '%answers-live:20261230130100%' THEN 'already applied' WHEN md5(p.prosrc) = '3476f3ad9878965298e29975ce20b2a3' THEN 'from 20261224090000' ELSE 'UNEXPECTED ' || md5(p.prosrc) END AS version
FROM pg_proc p WHERE p.oid = 'public.my_dashboard()'::regprocedure;
