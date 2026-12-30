-- Read-only, one query. Run before applying 20261230120000_expense_changes_in_activity.sql. Every column must be true. (It reads the catalogue only, no rows of the trips.)
--   expense_history_as_expected        the record the new feed lines are written from has the columns the trigger reads
--   expense_changes_are_recorded       and it is being written: the two triggers on expenses are there and switched on
--   activity_feed_as_expected          the columns the lines go into
--   membership_is_active_only          is_trip_participant() counts active people only, which the new read rule relies on
--   one_permissive_read_rule           the feed has one rule that lets people read it, which the new rule narrows
--   names_free_or_already_applied      none of the migration's three objects is there, or all of them are (never only some)
SELECT
  (SELECT count(*) = 7 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'expense_history'
     AND column_name IN ('expense_id', 'trip_id', 'actor', 'action', 'before', 'after', 'at')) AS expense_history_as_expected,
  (SELECT count(*) = 2 FROM pg_trigger WHERE tgrelid = to_regclass('public.expenses') AND tgname IN ('trg_log_expense_change', 'trg_log_expense_delete') AND tgenabled <> 'D') AS expense_changes_are_recorded,
  (SELECT count(*) = 6 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'activity_feed'
     AND column_name IN ('trip_id', 'actor', 'verb', 'entity', 'metadata', 'created_at')) AS activity_feed_as_expected,
  EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = to_regprocedure('public.is_trip_participant(uuid,uuid)') AND p.prosrc ~* '\mactive\M') AS membership_is_active_only,
  (SELECT count(*) = 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_feed' AND cmd IN ('SELECT', 'ALL') AND permissive = 'PERMISSIVE') AS one_permissive_read_rule,
  (SELECT count(*) IN (0, 3) FROM (
     SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.log_expense_activity()')
     UNION ALL SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.expense_history') AND tgname = 'zz_log_expense_activity'
     UNION ALL SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'activity_feed' AND policyname = 'Expense lines are for those on the trip') AS x) AS names_free_or_already_applied;
