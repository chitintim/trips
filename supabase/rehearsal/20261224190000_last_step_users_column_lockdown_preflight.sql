-- Read-only. Run before applying 20261224190000_last_step_users_column_lockdown.sql. Expected: every boolean true. TELL THE OWNER: the front end that no longer reads the private
-- columns must be the only one in use; this file cannot see that. rules_reading_users lists the row rules the migration rewrites (information).
SELECT
  to_regclass('public.trip_joins') IS NOT NULL AND to_regprocedure('public.get_my_profile()') IS NOT NULL AND to_regprocedure('public.get_trip_emails(uuid)') IS NOT NULL
    AND to_regprocedure('public.get_payees(uuid[])') IS NOT NULL AND to_regprocedure('public.get_trip_people(uuid)') IS NOT NULL
    AND to_regprocedure('public.list_users_for_admin()') IS NOT NULL AS contact_functions_present,
  to_regclass('public._users_lockdown_backup') IS NULL AS not_yet_applied,
  has_column_privilege('authenticated', 'public.users', 'email', 'SELECT') AS private_columns_still_readable,
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'a_money_lockdown') AS money_lockdown_applied_information_only,
  (SELECT count(*) FROM pg_policies WHERE NOT (schemaname = 'public' AND tablename = 'users') AND coalesce(qual, '') || coalesce(with_check, '') ~ '\musers\M') AS rules_reading_users;
