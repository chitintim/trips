-- Read-only pre-flight for 20261223140000_removed_member_policies.sql. Expect: policies = 20, new_functions = 0 (first apply), helpers = 2.
SELECT
  (SELECT count(*) FROM pg_policies q WHERE (q.schemaname, q.tablename) IN (('public', 'planning_sections'), ('public', 'options'), ('public', 'comments'), ('public', 'selections'))
       AND q.policyname ~ '^(Users can (view|create|update|delete)|Trip organizers can)')
  + (SELECT count(*) FROM pg_policies q WHERE (q.schemaname = 'public' AND q.tablename = 'option_votes' AND q.policyname = 'Participants can delete their own vote')
       OR (q.schemaname = 'public' AND q.tablename = 'reactions' AND q.policyname = 'Users can delete their own reactions')
       OR (q.schemaname = 'storage' AND q.tablename = 'objects' AND q.policyname IN ('Users can read receipts for their trips', 'Users can delete their own receipts'))) AS policies,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('_can_edit_plan', '_receipt_file_locked')) AS new_functions,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('is_trip_participant', 'is_trip_organizer')) AS helpers;
