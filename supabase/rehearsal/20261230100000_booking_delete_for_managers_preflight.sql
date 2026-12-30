-- Read-only. Run before applying 20261230100000_booking_delete_for_managers.sql. Every column must be true.
SELECT
  to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NOT NULL AS manage_function_applied,
  (SELECT count(*) = 1 AND bool_and(policyname IN ('Organizers can delete bookings', 'Trip managers can delete bookings'))
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings' AND cmd IN ('DELETE', 'ALL')) AS one_delete_rule_as_expected,
  has_table_privilege('authenticated', 'public.bookings', 'DELETE') AS signed_in_may_delete,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.bookings'::regclass AND tgname = 'trigger_queue_booking_file' AND tgenabled <> 'D') AS deleted_files_are_queued;
