-- Read only. Run before 20261224100000_email_choices_and_updates.sql; every line should say ok = true.
SELECT 'third release columns' AS check, (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'
         AND ((table_name = 'users' AND column_name IN ('email_notifications_enabled', 'deleted_at')) OR (table_name = 'trips' AND column_name IN ('archived_at', 'chase_settings', 'time_zone')))) = 5 AS ok
UNION ALL SELECT 'engine and guards', to_regclass('public.reminder_engine_config') IS NOT NULL AND to_regprocedure('public.guard_archived_trip()') IS NOT NULL
         AND to_regprocedure('public.attach_deleted_account_guards()') IS NOT NULL
UNION ALL SELECT 'new names free or already ours', to_regclass('public.trip_updates') IS NULL
         OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_updates' AND column_name = 'body');
-- how many people will start with both switches off (a number only)
SELECT count(*) AS people_with_emails_off FROM public.users WHERE email_notifications_enabled = false;
