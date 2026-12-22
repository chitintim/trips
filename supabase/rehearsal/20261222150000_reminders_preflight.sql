-- PRE-FLIGHT for 20261222150000_reminders.sql. READ-ONLY: paste into the Supabase SQL editor (or `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Safe to apply when: A shows all zeros (after the apply: a = 3, b = 1, c = 2, d = 0 wrong types), B shows 1 and 'jsonb', C shows no default (and stays so after the apply: only the cut-over sets one), E shows no rows over 100.

-- A. Nothing of this migration is there yet
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name IN ('status', 'title', 'detail')) AS a_notification_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name = 'reminders_muted') AS b_muted_column,
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname IN ('reminder_engine_config', 'reminder_run_log')) AS c_tables,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND ((table_name = 'notifications' AND column_name IN ('status', 'title', 'detail') AND data_type <> 'text') OR (table_name = 'trip_participants' AND column_name = 'reminders_muted' AND data_type <> 'boolean'))) AS d_wrong_type;

-- B. What the migration relies on: the unique lock on dedupe_key (must be 1) and trips.chase_settings as jsonb
SELECT
  (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.notifications'::regclass AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (dedupe_key)') AS b_dedupe_unique,
  (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'chase_settings') AS b_chase_settings_type;

-- C. trips.chase_settings today (expected: no default, before AND after the migration; the cut-over file sets one once the new engine is live)
SELECT column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'chase_settings';

-- D. How the trips are set today (the new default does not change these): reminders on / off / unset
SELECT count(*) FILTER (WHERE chase_settings IS NULL) AS no_settings,
       count(*) FILTER (WHERE chase_settings ->> 'enabled' = 'true') AS reminders_on,
       count(*) FILTER (WHERE chase_settings IS NOT NULL AND coalesce(chase_settings ->> 'enabled', 'false') <> 'true') AS reminders_off
FROM public.trips;

-- E. Size of the log the new columns and indexes go on (a few thousand rows is nothing; the index build holds a short lock)
SELECT count(*) AS notifications_rows, count(*) FILTER (WHERE channel = 'skipped') AS channel_skipped_rows FROM public.notifications;
