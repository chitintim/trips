SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Reminder engine, database part (W4-B). Plain words: this migration only ADDS things. It sends nothing, schedules nothing, and writes no notification row.
--
--   notifications.status text NULL   what happened to this email: 'pending' (claimed, send in flight; stale after 15 minutes), 'sent' (the provider accepted it),
--                                    'failed' (the send failed; retried the next hour unless detail starts 'permanent'), 'skipped' (deliberately not sent).
--                                    NULL = a row written by the old engine or by payment-notice / receipt-notice: it counts as SENT unless channel = 'skipped'.
--                                    Only sent rows count toward the daily and per-item caps and "already announced" checks. sent_at doubles as "last claimed or sent at".
--   notifications.title text NULL    a snapshot of what the email was about, so a to-do deleted later still reads right in the organiser's "what was sent" list.
--   notifications.detail text NULL   a short reason code ('opted_out', 'no_provider', 'muted', 'paused', 'send_failed', 'permanent:422'). Never an address or a provider message.
--   trip_participants.reminders_muted boolean NOT NULL DEFAULT false   "no reminder emails from THIS trip" for one person (set by the email-unsubscribe function, honoured by the engine).
--   public.reminder_engine_config    one row: mode 'off' | 'dry_run' | 'digest_preview' | 'live' and the hour of the daily email. Starts as 'dry_run' (no email; only the housekeeping the old
--                                    daily job did). 'digest_preview' is for the release window: as live, but the daily email is only planned, except "We have an answer". 'live' sends.
--                                    Changed by hand (supabase/rehearsal/20261222150000_reminders_cron_cutover.sql). A missing row is read as 'dry_run'.
--   public.reminder_run_log          one row per engine run (counts, and in a dry run the plan: who would get what, never addresses). The engine prunes rows older than 30 days.
-- NOT in this migration, on purpose: the cron schedule (hourly), the switch to live, and the "new trips start with reminders on" column default on trips.chase_settings.
-- THIS MIGRATION CHANGES NOTHING ABOUT WHO GETS EMAIL. The old auto-chase (still deployed when this is applied, and again after a function rollback) ignores reminder_engine_config.mode and
-- emails every trip whose chase_settings say enabled, so a default set here would really email a newly created trip. Those statements are run last, by hand, once the new engine is live:
-- supabase/rehearsal/20261222150000_reminders_cron_cutover.sql.
--
-- BACKWARD COMPATIBLE: new nullable columns and tables only. The old auto-chase, payment-notice and receipt-notice insert into notifications without naming the new columns
-- and keep working; an old client's `select *` just gets extra fields.
-- RE-RUNNABLE: IF NOT EXISTS / DROP CONSTRAINT IF EXISTS / ON CONFLICT DO NOTHING / idempotent REVOKE and GRANT.
-- ROLLBACK (nothing existing depends on these until the new functions ship; if the cut-over was run, do its rollback first):
--   DROP TABLE IF EXISTS public.reminder_run_log; DROP TABLE IF EXISTS public.reminder_engine_config;
--   ALTER TABLE public.trip_participants DROP COLUMN IF EXISTS reminders_muted;
--   DROP INDEX IF EXISTS public.notifications_user_kind_entity_idx, public.notifications_trip_sent_at_idx, public.notifications_open_status_idx;
--   ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_status_check;
--   ALTER TABLE public.notifications DROP COLUMN IF EXISTS status, DROP COLUMN IF EXISTS title, DROP COLUMN IF EXISTS detail;

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_type text;
BEGIN
  IF to_regclass('public.notifications') IS NULL OR to_regclass('public.trips') IS NULL OR to_regclass('public.trip_participants') IS NULL THEN
    RAISE EXCEPTION 'reminders migration: notifications / trips / trip_participants are missing; this is not the expected database';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.notifications'::regclass AND contype = 'u'
                   AND pg_get_constraintdef(oid) = 'UNIQUE (dedupe_key)') THEN
    RAISE EXCEPTION 'reminders migration: notifications has no unique constraint on dedupe_key; the engine relies on it as its lock';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'chase_settings' AND data_type = 'jsonb') THEN
    RAISE EXCEPTION 'reminders migration: trips.chase_settings (jsonb) is missing';
  END IF;
  FOR v_type IN
    SELECT c.table_name || '.' || c.column_name || ' is ' || c.data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND ((c.table_name = 'notifications' AND c.column_name IN ('status', 'title', 'detail') AND c.data_type <> 'text')
        OR (c.table_name = 'trip_participants' AND c.column_name = 'reminders_muted' AND c.data_type <> 'boolean'))
  LOOP
    RAISE EXCEPTION 'reminders migration: a column already exists with another type (%); inspect it before applying', v_type;
  END LOOP;
  IF to_regclass('public.reminder_engine_config') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'reminder_engine_config' AND column_name = 'mode') THEN
    RAISE EXCEPTION 'reminders migration: reminder_engine_config already exists with another shape; inspect it before applying';
  END IF;
  IF to_regclass('public.reminder_run_log') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'reminder_run_log' AND column_name = 'counts') THEN
    RAISE EXCEPTION 'reminders migration: reminder_run_log already exists with another shape; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- notifications: status, title, detail (nullable, no default, no backfill: a metadata-only change)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS status text;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS detail text;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_status_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_status_check
  CHECK (status IS NULL OR status IN ('pending', 'sent', 'failed', 'skipped')) NOT VALID;
ALTER TABLE public.notifications VALIDATE CONSTRAINT notifications_status_check;

COMMENT ON COLUMN public.notifications.status IS 'pending (claimed, send in flight) | sent | failed (retried unless detail starts permanent) | skipped. NULL = written by the old engine or by payment-notice / receipt-notice: counts as sent unless channel = skipped. Only sent counts toward caps.';
COMMENT ON COLUMN public.notifications.title IS 'Snapshot of what the email was about (so a deleted to-do still reads right in the organiser''s list).';
COMMENT ON COLUMN public.notifications.detail IS 'Short reason code (opted_out, no_provider, muted, paused, send_failed, permanent:<status>). Never an address or a provider message.';

CREATE INDEX IF NOT EXISTS notifications_user_kind_entity_idx ON public.notifications (user_id, kind, entity_id);
CREATE INDEX IF NOT EXISTS notifications_trip_sent_at_idx ON public.notifications (trip_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS notifications_open_status_idx ON public.notifications (status, sent_at) WHERE status IN ('pending', 'failed');

-- ---------------------------------------------------------------------------------------------------------------------
-- trip_participants: a person's own mute for one trip
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS reminders_muted boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.trip_participants.reminders_muted IS 'The person asked for no reminder emails from this trip (set by the email-unsubscribe function). The engine skips them for this trip.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The engine's own two tables (service role only)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.reminder_engine_config (
  id          boolean     PRIMARY KEY DEFAULT true CONSTRAINT reminder_engine_config_single_row CHECK (id),
  mode        text        NOT NULL DEFAULT 'dry_run' CONSTRAINT reminder_engine_config_mode_check CHECK (mode IN ('off', 'dry_run', 'digest_preview', 'live')),
  digest_hour integer     NOT NULL DEFAULT 8 CONSTRAINT reminder_engine_config_hour_check CHECK (digest_hour BETWEEN 0 AND 23),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- the table is created IF NOT EXISTS: restate the check so an earlier three-value one is widened too
ALTER TABLE public.reminder_engine_config DROP CONSTRAINT IF EXISTS reminder_engine_config_mode_check;
ALTER TABLE public.reminder_engine_config ADD CONSTRAINT reminder_engine_config_mode_check CHECK (mode IN ('off', 'dry_run', 'digest_preview', 'live'));
COMMENT ON TABLE public.reminder_engine_config IS 'One row. mode: off = the engine does nothing; dry_run = no email, only the housekeeping the old daily job did (what it WOULD send is in reminder_run_log.plan); digest_preview = for the release window: as live, but the daily email is only planned, except "We have an answer"; live = it sends. digest_hour = the hour (on each person''s own clock) the daily email goes out.';
INSERT INTO public.reminder_engine_config (id, mode) VALUES (true, 'dry_run') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.reminder_run_log (
  id     uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at timestamptz NOT NULL DEFAULT now(),
  mode   text        NOT NULL,
  ok     boolean     NOT NULL DEFAULT true,
  counts jsonb       NOT NULL DEFAULT '{}'::jsonb,
  plan   jsonb,
  error  text
);
COMMENT ON TABLE public.reminder_run_log IS 'One row per reminder engine run: counts, and in a dry run the plan (user ids, trip ids, kinds, subjects; never addresses). Pruned after 30 days by the engine.';
CREATE INDEX IF NOT EXISTS reminder_run_log_run_at_idx ON public.reminder_run_log (run_at DESC);

ALTER TABLE public.reminder_engine_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_run_log ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON TABLE public.reminder_engine_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reminder_engine_config TO service_role;
REVOKE ALL ON TABLE public.reminder_run_log FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.reminder_run_log TO service_role;

NOTIFY pgrst, 'reload schema';
