-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Scheduled jobs (pg_cron) and the extensions the project needs.
-- Status of this file: DUMPED from cron.job, with every token replaced by a placeholder. The real command holds the project service key: never copy it here.
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- To switch a job off and on again without losing its command, use cron.alter_job (docs/RUNBOOK.md, "Switch things off").
-- =====================================================================================================================

-- Extensions installed:
--   pg_cron 1.6.4
--   pg_net 0.19.5
--   pg_stat_statements 1.11
--   pgcrypto 1.3
--   plpgsql 1.0
--   supabase_vault 0.3.1
--   uuid-ossp 1.1

-- Jobs:

-- job 2: auto-chase-daily, schedule "0 9 * * *" (UTC), active = true
SELECT cron.schedule('auto-chase-daily', '0 9 * * *', $cmd$
  SELECT net.http_post(
    url := 'https://vrmhwfrpdaiovulornli.supabase.co/functions/v1/auto-chase',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>',
      'x-cron-secret', (SELECT value FROM public.app_secrets WHERE name = 'auto_chase_cron_secret')
    ),
    body := '{}'::jsonb
  ) AS request_id;
  $cmd$);

-- job 1: refresh-fx-rates-daily, schedule "30 16 * * 1-5" (UTC), active = true
SELECT cron.schedule('refresh-fx-rates-daily', '30 16 * * 1-5', $cmd$
  SELECT net.http_post(
    url := 'https://vrmhwfrpdaiovulornli.supabase.co/functions/v1/refresh-fx-rates',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer <SERVICE_ROLE_JWT: kept in Supabase, never stored in the repo>"}'::jsonb,
    body := '{}'::jsonb
  ) AS request_id;
  $cmd$);
