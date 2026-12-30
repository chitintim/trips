-- PRE-FLIGHT of 20261230130200_dashboard_creator_column (read only; run after 20261230130100, before applying this). Expected: a = 'from 20261230130100' (after it: 'already applied').
SELECT 'a' AS check, CASE WHEN p.prosrc LIKE '%creator-powers:20261230130200%' THEN 'already applied' WHEN md5(p.prosrc) = '8a488169a2f2981256a6a1a7be210f0b' THEN 'from 20261230130100' ELSE 'UNEXPECTED ' || md5(p.prosrc) END AS version
FROM pg_proc p WHERE p.oid = 'public.my_dashboard()'::regprocedure;
