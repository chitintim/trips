-- Read-only, one query. Run before applying 20261230100200_making_a_trip_grants_nothing.sql. Every true/false column must be true. The last three are COUNTS to read, not to pass:
--   makers_off_their_trip > 0: somebody can read a trip they are off; apply the same day. makers_stepped_down: they lose the organiser buttons.
--   trips_with_no_organiser > 0: a site admin appoints an organiser on those trips BEFORE the migration, or only a site admin can run them.
SELECT
  to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NOT NULL AS manage_function_applied,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.can_view_trip(uuid,uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('ba6173c453c4a870f41e261ecfadae9a', 'a23d447c85904559fb4b0d09bc74e55b')) AS can_view_trip_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public._can_edit_plan(uuid,uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('78ef581455c8c71cc42111f48dac94f9', '3446aa6976530f179a34b6c75460858d')) AS can_edit_plan_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public._caller_related_to_trip(uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('4d90e9f7c11f04bf7f2de3fec0e75ce6', 'd584d6530061ae070fc18ac603d8a426')) AS caller_related_to_trip_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public._settlement_can_manage(uuid,uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('146b9b421ed1e007fb12a897e0c13d18', '9efb0024047e0245faba27bf0359e2ae')) AS settlement_can_manage_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.settlement_assert_can_manage(uuid,uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('2adc1d2b8c913763a5742024e856db92', 'f78aa36ab6410cf566e987f9365be2e0')) AS settlement_assert_can_manage_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.assert_can_manage_trip(uuid,uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('6d9f185c5a2b1af2534464b86799f349', 'f63c363921fdf6e42beaad8520e0a974')) AS assert_can_manage_trip_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.claim_todo(text,uuid,text)') AND md5(replace(p.prosrc, E'\r', '')) IN ('e528b6643fcfb7cd53799afd9cb2b3c2', 'f557ab04ec42f2a2e989d1d8c5452b71')) AS claim_todo_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.delete_question(uuid)') AND md5(replace(p.prosrc, E'\r', '')) IN ('24f0715dfc602d814730019307e9fbc9', '7b03275f263cce74fe0738cf4ae05e71')) AS delete_question_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.reset_trip_confirmations(uuid,boolean)') AND md5(replace(p.prosrc, E'\r', '')) IN ('e0059b8c1c3337177f900a22f106de4c', '821e3713994e67de0659f56b21ae9099')) AS reset_trip_confirmations_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.guard_todo_update()') AND md5(replace(p.prosrc, E'\r', '')) IN ('0cb1899377498b151526bc21477935ad', 'e928941ba2fbc3162eb3770f88f0e1de')) AS guard_todo_update_expected,
  (SELECT count(*) FROM public.trips t WHERE t.created_by IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = t.id AND p.user_id = t.created_by AND p.active)) AS makers_off_their_trip,
  (SELECT count(*) FROM public.trips t JOIN public.trip_participants p ON p.trip_id = t.id AND p.user_id = t.created_by AND p.active AND p.role::text <> 'organizer') AS makers_stepped_down,
  (SELECT count(*) FROM public.trips t WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants p JOIN public.users u ON u.id = p.user_id
     WHERE p.trip_id = t.id AND p.active AND p.role::text = 'organizer' AND u.deleted_at IS NULL)) AS trips_with_no_organiser;
