-- Read-only pre-flight for 20261223110000_trip_lifecycle.sql. Run each SELECT before applying.
-- 1. None of the new names exists yet (expect 0 rows, or all of them after an apply).
SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('archived_at', 'archived_by', 'hidden_at', 'left_at', 'is_test') ORDER BY 1, 2;
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('set_trip_archived', 'leave_trip', 'delete_trip', 'leave_all_trips') ORDER BY 1;
-- 2. The second release is in (expect 4 rows).
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('my_dashboard', 'join_trip_via_link', '_assert_active_manager', 'guard_last_organiser') ORDER BY 1;
-- 3. Tables with a trip_id and no cascading foreign key to trips (delete_trip clears these itself; expect expense_history, invitation_redemptions and nothing surprising).
SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'trip_id' AND NOT a.attisdropped
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'public.trips'::regclass) ORDER BY 1;
-- 4. Foreign keys onto trips that do NOT cascade or set null (expect 0 rows: one would block a delete).
SELECT conrelid::regclass, conname, confdeltype FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.trips'::regclass AND confdeltype NOT IN ('c', 'n');
-- 5. The policy and grant this migration removes.
SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'trips' AND cmd = 'DELETE';
