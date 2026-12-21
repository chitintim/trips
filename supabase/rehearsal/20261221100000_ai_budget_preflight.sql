-- READ-ONLY pre-flight for 20261221100000_ai_budget.sql (W1-C). Run in the SQL editor before the rehearsal; every row should say what is expected. Changes nothing.

-- 1. The objects the migration needs exist, and the ones it creates do not (expected: need_present all true, will_create all false)
SELECT 'tables the migration needs' AS check, to_regclass('public.users') IS NOT NULL AS users, to_regclass('public.trips') IS NOT NULL AS trips, to_regclass('public.rate_limits') IS NOT NULL AS rate_limits,
       to_regclass('public.ai_usage') IS NOT NULL AS ai_usage, to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NOT NULL AS is_trip_organizer;
SELECT 'objects the migration creates (all false = fresh)' AS check, to_regclass('public.rate_limit_config') IS NOT NULL AS rate_limit_config, to_regclass('public.ai_budget_config') IS NOT NULL AS ai_budget_config,
       to_regclass('public.ai_budget_reservations') IS NOT NULL AS ai_budget_reservations, to_regprocedure('public.ai_budget_reserve(uuid,uuid,text,numeric,boolean)') IS NOT NULL AS reserve_fn;

-- 2. consume_rate_limit today: the live body takes the caller's numbers (expected: takes_caller_numbers true before, false after) and who may run it (before: anon true)
SELECT 'consume_rate_limit' AS check, (SELECT prosrc LIKE '%LEAST(p_capacity%' FROM pg_proc WHERE proname = 'consume_rate_limit' AND pronamespace = 'public'::regnamespace) AS takes_caller_numbers,
       has_function_privilege('anon', 'public.consume_rate_limit(text,integer,integer)', 'EXECUTE') AS anon_can_run, has_function_privilege('authenticated', 'public.consume_rate_limit(text,integer,integer)', 'EXECUTE') AS signed_in_can_run;

-- 3. Existing buckets: any inflated far above the new sizes (parse_receipt 20, ingest 10, nudge_draft 20, reorganize 5, trip_chat 30 / organiser 40, payment_notice 60, receipt_notice 60)? They are pulled down at the next call.
SELECT feature, count(*) AS rows, max(tokens) AS max_tokens FROM public.rate_limits GROUP BY feature ORDER BY feature;
SELECT 'features in use that the config does not know (expected: none)' AS check, string_agg(DISTINCT feature, ', ') AS features
  FROM public.rate_limits WHERE feature NOT IN ('parse_receipt', 'trip_chat', 'trip_chat_org', 'ingest', 'nudge_draft', 'reorganize', 'payment_notice', 'receipt_notice');

-- 4. What is already spent (the new caps are site 15 a day / 150 a month, person 3 / 1.50 a day): today (UTC), this month, and the biggest person today
SELECT 'ai spend (USD)' AS check,
       coalesce(sum(estimated_cost_usd) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS today_utc,
       coalesce(sum(estimated_cost_usd) FILTER (WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'), 0) AS this_month_utc
  FROM public.ai_usage;
SELECT 'biggest person today (USD)' AS check, coalesce(max(s), 0) AS max_today FROM (
  SELECT user_id, sum(estimated_cost_usd) AS s FROM public.ai_usage WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' GROUP BY user_id) x;

-- 5. The public-link counters the migration replaces exist, and W1-B's purge job is there (expected: both tables true; purge job true once 20261221090000 is applied)
SELECT 'public-link counters' AS check, to_regclass('public.payment_confirm_rate_limits') IS NOT NULL AS payment_confirm_table, to_regclass('public.receipt_claim_rate_limits') IS NOT NULL AS receipt_claim_table,
       to_regprocedure('public.payment_confirm_rate_hit(text,integer,integer)') IS NOT NULL AS payment_confirm_fn, to_regprocedure('public.receipt_claim_rate_hit(text,integer,integer)') IS NOT NULL AS receipt_claim_fn;
SELECT 'W1-B purge job (cron)' AS check, EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'purge-logs') AS purge_job_present;

-- 6. pg_cron is available for the nightly expiry job (expected: true)
SELECT 'pg_cron' AS check, to_regnamespace('cron') IS NOT NULL AS available;

-- 7. The function versions to redeploy over (record these before the deploy): run list_edge_functions in the Supabase tool and note the versions of ingest, nudge-draft, reorganize-plan, parse-receipt, trip-chat.
