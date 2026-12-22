-- READ ONLY. Run before applying 20261223100000_calendar_links.sql.
SELECT 'dependencies present' AS check_name, to_regprocedure('public._bump_row_version()') IS NOT NULL
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='bookings' AND column_name='end_date')
  AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trips' AND column_name='time_zone') AS ok
UNION ALL SELECT 'nothing of this migration exists yet', to_regclass('public.calendar_feed_links') IS NULL AND to_regprocedure('public.calendar_feed(text)') IS NULL
UNION ALL SELECT 'trip_actions has no updated_at yet', NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='trip_actions' AND column_name='updated_at');
