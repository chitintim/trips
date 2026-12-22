-- READ-ONLY pre-flight for 20261222100000_admin_health.sql (W2-F). Run in the SQL editor before the rehearsal; every row says what is expected. Changes nothing.
-- Needs the wave-1 migration 20261221100000_ai_budget.sql applied first (it is on live before this one).

-- 1. What the migration needs exists, and what it creates does not yet (expected: needs all true, will_create all false)
SELECT 'tables the migration reads' AS check, to_regclass('public.ai_budget_config') IS NOT NULL AS ai_budget_config, to_regclass('public.ai_budget_reservations') IS NOT NULL AS ai_budget_reservations,
       to_regclass('public.client_errors') IS NOT NULL AS client_errors, to_regclass('public.notifications') IS NOT NULL AS notifications, to_regclass('public.fx_rates') IS NOT NULL AS fx_rates,
       to_regclass('public.ai_usage') IS NOT NULL AS ai_usage, to_regclass('public.chat_actions') IS NOT NULL AS chat_actions;
SELECT 'objects the migration creates (all false = fresh)' AS check, to_regclass('public.job_runs') IS NOT NULL AS job_runs, to_regprocedure('public.admin_health()') IS NOT NULL AS admin_health,
       to_regprocedure('public.health_ping()') IS NOT NULL AS health_ping;

-- 2. The scheduled jobs the Health tab will report on (expected: auto-chase-daily and refresh-fx-rates-daily, both active)
SELECT jobname, schedule, active FROM cron.job ORDER BY jobname;

-- 3. The most recent scheduler results, so the "Daily reminders" card is no surprise (expected: status succeeded; "succeeded" only means the request was sent, not that the function worked)
SELECT j.jobname, d.status, d.start_time FROM cron.job j LEFT JOIN LATERAL (SELECT status, start_time FROM cron.job_run_details WHERE jobid = j.jobid ORDER BY start_time DESC LIMIT 1) d ON true ORDER BY j.jobname;

-- 4. What the Health tab will say about the data it reads, ahead of time (counts only)
SELECT 'browser errors last 24 h' AS check, count(*) AS n FROM public.client_errors WHERE created_at >= now() - interval '24 hours';
SELECT 'exchange rates last fetched' AS check, max(fetched_at) AS at FROM public.fx_rates;
SELECT 'ai_usage: last logged call and calls in 30 days (finding AI-16: 0 calls would mean logging is not recording)' AS check, max(created_at) AS last_call, count(*) FILTER (WHERE created_at >= now() - interval '30 days') AS calls_30d FROM public.ai_usage;
SELECT 'site spend caps' AS check, daily_usd, monthly_usd FROM public.ai_budget_config WHERE scope = 'site';
SELECT 'reminder items by channel, last 24 h' AS check, channel, count(*) AS n FROM public.notifications WHERE sent_at >= now() - interval '24 hours' GROUP BY channel ORDER BY channel;

-- 5. Safe to apply when: group 1 needs = all true and will_create = all false; group 2 shows both jobs active.
