SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- ADMIN HEALTH (W2-F, finding ids OPS-12, NTF-5, AI-16, PPL-22, PRD-4, NOTIFY-06, HEALTH).
-- Goal: the site admin learns about failures before the people on the trips do.
--   1. public.job_runs: one row per run of a scheduled edge function (auto-chase, refresh-fx-rates), written by the function itself with the service role. Nobody else can read or write it.
--   2. public.admin_health(): admin only. One call returns the checks the Health tab shows. Every check is {key, title, status 'green' | 'amber' | 'red', summary, todo, details} in plain words.
--      It reads: job_runs, cron.job_run_details (if pg_cron is there), client_errors, notifications, fx_rates, ai_usage + ai_budget_config + ai_budget_reservations, trip_participants, chat_actions, expenses (+ splits, line items),
--      and the database's own grants (the same questions supabase/checks/api_surface.sql and supabase/checks/money_integrity.sql ask, as counts).
--      It returns first names only (none are needed today) and never an email, a user id or a page address.
--   3. public.health_ping(): callable by anyone, including signed-out. Returns {ok: true, last_auto_chase_ok_at}. Used by .github/workflows/uptime.yml. It is the ONE addition to the list of functions anon may call.
-- ADDITIVE AND RE-RUNNABLE. Depends on the wave-1 migrations (ai_budget_config, ai_budget_reservations). Old front ends and functions are not affected: nothing existing is changed.
-- Rollback: DROP FUNCTION public.admin_health(), public.health_ping(), public._health_ago(timestamptz), public._health_check(text, text, text, text, text, jsonb); DROP TABLE public.job_runs;

DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.ai_budget_config') IS NULL OR to_regclass('public.ai_budget_reservations') IS NULL THEN
    RAISE EXCEPTION 'admin health: the AI budget tables are missing (apply 20261221100000_ai_budget.sql first)';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing
  FROM (VALUES
    ('client_errors', 'message'), ('client_errors', 'app_version'), ('client_errors', 'created_at'),
    ('notifications', 'channel'), ('notifications', 'sent_at'),
    ('fx_rates', 'fetched_at'),
    ('ai_usage', 'estimated_cost_usd'), ('ai_usage', 'created_at'),
    ('chat_actions', 'status'), ('chat_actions', 'started_at'),
    ('trip_participants', 'waitlist_offer_expires_at'),
    ('expenses', 'claim_deadline'), ('expenses', 'claims_closed_at'), ('expenses', 'claims_sent_at'),
    ('users', 'role'), ('users', 'first_name')
  ) x(t, c)
  WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'admin health: expected columns are missing: %', v_missing;
  END IF;
  IF to_regclass('public.job_runs') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'job_runs' AND column_name = 'counts') THEN
    RAISE EXCEPTION 'admin health: public.job_runs already exists with a different shape';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- job_runs: service role only (RLS on, no policy, no client privilege)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text NULL
);
CREATE INDEX IF NOT EXISTS job_runs_job_finished_idx ON public.job_runs (job, finished_at DESC);
ALTER TABLE public.job_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.job_runs TO service_role;
COMMENT ON TABLE public.job_runs IS 'One row per run of a scheduled edge function (auto-chase, refresh-fx-rates), written by the function with the service role. Read by admin_health() and health_ping(). Rows older than 90 days are removed by the function that writes them.';

-- ---------------------------------------------------------------------------------------------------------------------
-- small private helpers (nobody calls them directly; the two public functions below run as the owner)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._health_ago(p_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_at IS NULL THEN 'never'
    WHEN now() - p_at < interval '1 minute' THEN 'just now'
    WHEN now() - p_at < interval '1 hour' THEN floor(extract(epoch FROM now() - p_at) / 60)::int || ' minutes ago'
    WHEN now() - p_at < interval '2 days' THEN floor(extract(epoch FROM now() - p_at) / 3600)::int || ' hours ago'
    ELSE floor(extract(epoch FROM now() - p_at) / 86400)::int || ' days ago'
  END
$$;

CREATE OR REPLACE FUNCTION public._health_check(p_key text, p_title text, p_status text, p_summary text, p_todo text, p_details jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object('key', p_key, 'title', p_title, 'status', p_status, 'summary', p_summary, 'todo', p_todo, 'details', coalesce(p_details, '{}'::jsonb))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- health_ping(): the uptime check's door. Says the database answers and when the daily run last succeeded. Nothing else.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.health_ping()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'last_auto_chase_ok_at', (SELECT max(finished_at) FROM public.job_runs WHERE job = 'auto-chase' AND ok)
  )
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- admin_health(): the Health tab
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_checks jsonb := '[]'::jsonb;
  v_status text;
  v_summary text;
  v_todo text;
  v_n bigint;
  v_m bigint;
  v_k bigint;
  v_json jsonb;
  v_json2 jsonb;
  v_last public.job_runs%ROWTYPE;
  v_last_ok timestamptz;
  v_cron_bad text;
  v_cron jsonb := '[]'::jsonb;
  v_queued timestamptz;
  v_unfinished boolean;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_spend_day numeric;
  v_spend_month numeric;
  v_cap_day numeric;
  v_cap_month numeric;
  v_ratio numeric;
  v_fx timestamptz;
  v_allowed_anon text[] := ARRAY['validate_invitation_code', 'get_invitation_preview', 'log_invitation_attempt', 'log_client_error', 'health_ping'];
BEGIN
  IF v_uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.role::text = 'admin') THEN
    RAISE EXCEPTION 'Site admins only' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;

  -- 1. the daily reminder run -----------------------------------------------------------------------------------------
  SELECT * INTO v_last FROM public.job_runs WHERE job = 'auto-chase' ORDER BY finished_at DESC LIMIT 1;
  SELECT max(finished_at) INTO v_last_ok FROM public.job_runs WHERE job = 'auto-chase' AND ok;
  v_cron_bad := NULL;
  IF to_regclass('cron.job_run_details') IS NOT NULL THEN
    BEGIN
      EXECUTE $q$
        SELECT coalesce(jsonb_agg(jsonb_build_object('job', j.jobname, 'status', r.status, 'at', r.start_time, 'message', left(coalesce(r.return_message, ''), 120)) ORDER BY j.jobname), '[]'::jsonb)
        FROM cron.job j
        LEFT JOIN LATERAL (SELECT d.status, d.start_time, d.return_message FROM cron.job_run_details d WHERE d.jobid = j.jobid ORDER BY d.start_time DESC LIMIT 1) r ON true
        WHERE j.active
      $q$ INTO v_cron;
      SELECT string_agg(x ->> 'job', ', ') INTO v_cron_bad FROM jsonb_array_elements(v_cron) x WHERE x ->> 'status' IS NOT NULL AND x ->> 'status' <> 'succeeded';
      -- "succeeded" to the scheduler only means the request was QUEUED. The newest one that has had 15 minutes to finish:
      EXECUTE $q$
        SELECT max(d.start_time) FROM cron.job j JOIN cron.job_run_details d ON d.jobid = j.jobid
        WHERE j.jobname = 'auto-chase-daily' AND d.status = 'succeeded' AND d.start_time < now() - interval '15 minutes'
      $q$ INTO v_queued;
    EXCEPTION WHEN OTHERS THEN
      v_cron := '[]'::jsonb;
    END;
  END IF;
  -- Did the function actually run and finish (its own heartbeat row) since that request was queued?
  v_unfinished := v_queued IS NOT NULL AND (v_last.id IS NULL OR v_last.finished_at < v_queued);
  IF v_last.id IS NULL THEN
    v_status := 'amber';
    v_summary := 'No reminder run has been recorded yet.' || CASE WHEN v_unfinished THEN ' The scheduler sent a request ' || public._health_ago(v_queued) || ', but the function did not record a finished run.' ELSE '' END;
    v_todo := 'Normal until the next run after the auto-chase function is redeployed with the heartbeat. If it stays like this for more than a day after that, open Supabase, Edge Functions, auto-chase, Logs.';
  ELSIF v_last_ok IS NULL OR v_last_ok < now() - interval '26 hours' THEN
    v_status := 'red';
    v_summary := 'The reminder run has not worked for more than a day. Last good run: ' || public._health_ago(v_last_ok) || '.' || CASE WHEN v_unfinished THEN ' The scheduler is still sending requests, but the function is not finishing them.' ELSE '' END;
    v_todo := 'Open Supabase, Edge Functions, auto-chase, Logs and read the newest error. Then run the function once by hand (docs/RUNBOOK.md, Daily run). Until it works nobody is sent reminders.';
  ELSIF NOT v_last.ok THEN
    v_status := 'red';
    v_summary := 'The latest reminder run failed ' || public._health_ago(v_last.finished_at) || '.';
    v_todo := 'Open Supabase, Edge Functions, auto-chase, Logs and read the newest error.';
  ELSIF v_unfinished THEN
    v_status := 'amber';
    v_summary := 'The scheduler sent the reminder request ' || public._health_ago(v_queued) || ', but the function did not record a finished run. Last good run: ' || public._health_ago(v_last_ok) || '.';
    v_todo := 'The scheduler only queues the request. Open Supabase, Edge Functions, auto-chase, Logs: a refused (401) or timed-out call shows there (docs/RUNBOOK.md, section 4).';
  ELSIF v_cron_bad IS NOT NULL THEN
    v_status := 'amber';
    v_summary := 'The reminder run worked ' || public._health_ago(v_last_ok) || ', but the scheduler reported a problem with: ' || v_cron_bad || '.';
    v_todo := 'Open Supabase, Database, Cron jobs and read the latest message for that job.';
  ELSE
    v_status := 'green';
    v_summary := 'The reminder run finished ' || public._health_ago(v_last_ok) || '. It looked at ' || coalesce(v_last.counts ->> 'scanned_trips', '0') || ' trips and sent ' || coalesce(v_last.counts ->> 'emails_sent', '0') || ' emails.';
    v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('daily_run', 'Reminders', v_status, v_summary, v_todo,
    jsonb_build_object('last_ok_at', v_last_ok, 'last_run_at', v_last.finished_at, 'last_run_ok', v_last.ok, 'last_error', left(v_last.error, 300), 'last_queued_at', v_queued, 'counts', coalesce(v_last.counts, '{}'::jsonb), 'scheduler', v_cron));

  -- 2. things that went wrong in people's browsers (last 24 hours) ------------------------------------------------------
  SELECT count(*) INTO v_n FROM public.client_errors WHERE created_at >= now() - interval '24 hours';
  SELECT coalesce(jsonb_agg(g ORDER BY (g ->> 'count')::int DESC, g ->> 'message'), '[]'::jsonb) INTO v_json
  FROM (
    SELECT jsonb_build_object('message', left(e.message, 160), 'count', count(*), 'versions', (SELECT coalesce(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM unnest(array_agg(e.app_version)) v WHERE v IS NOT NULL), 'last_at', max(e.created_at)) AS g
    FROM public.client_errors e WHERE e.created_at >= now() - interval '24 hours'
    GROUP BY left(e.message, 160) ORDER BY count(*) DESC, left(e.message, 160) LIMIT 20
  ) t;
  SELECT coalesce(max((g ->> 'count')::int), 0) INTO v_m FROM jsonb_array_elements(v_json) g;
  IF v_n = 0 THEN
    v_status := 'green'; v_summary := 'No errors were reported from anyone''s browser in the last 24 hours.'; v_todo := 'Nothing to do.';
  ELSIF v_n >= 20 OR v_m >= 10 THEN
    v_status := 'red'; v_summary := v_n || ' errors were reported from people''s browsers in the last 24 hours; the most common happened ' || v_m || ' times.'; v_todo := 'Read the list below, starting at the top. If the same message shows on one app version, it came with a recent update: fix it or roll the update back.';
  ELSE
    v_status := 'amber'; v_summary := v_n || ' error' || CASE WHEN v_n = 1 THEN ' was' ELSE 's were' END || ' reported from people''s browsers in the last 24 hours.'; v_todo := 'Skim the list below. A single odd message is usually a bad connection; a message that repeats is worth fixing.';
  END IF;
  v_checks := v_checks || public._health_check('client_errors', 'Errors people hit', v_status, v_summary, v_todo, jsonb_build_object('total_24h', v_n, 'by_message', v_json));

  -- 3. emails ---------------------------------------------------------------------------------------------------------------
  SELECT coalesce(jsonb_object_agg(channel, n), '{}'::jsonb) INTO v_json FROM (SELECT channel, count(*) AS n FROM public.notifications WHERE sent_at >= now() - interval '24 hours' GROUP BY channel) c;
  v_n := coalesce((v_json ->> 'email')::bigint, 0);
  v_m := coalesce((v_json ->> 'skipped')::bigint, 0);
  IF v_last.id IS NOT NULL AND (v_last.counts ->> 'email_channel_available') = 'false' THEN
    v_status := 'red'; v_summary := 'The daily run could not send email at all: no email service is set up for it.'; v_todo := 'Check the email provider key in Supabase, Edge Functions, Secrets, then run the daily run once by hand.';
  ELSIF v_m > 0 AND v_n = 0 AND (v_last.counts ->> 'emails_sent') IS NOT NULL AND (v_last.counts ->> 'emails_sent')::int = 0 AND coalesce((v_last.counts ->> 'open_loops_found')::int, 0) > 0 THEN
    v_status := 'amber'; v_summary := v_m || ' reminder item' || CASE WHEN v_m = 1 THEN ' was' ELSE 's were' END || ' left unsent in the last 24 hours and none went out.'; v_todo := 'This is normal if everyone has switched reminders off. Otherwise open the email provider''s dashboard and look for rejected or bounced messages, then check auto-chase Logs for "email send failed".';
  ELSIF v_m > 0 THEN
    v_status := 'green'; v_summary := v_n || ' reminder item' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' emailed and ' || v_m || ' not emailed (reminders switched off, no address, or a send that failed) in the last 24 hours.'; v_todo := 'Nothing to do unless that second number looks high. Failed sends are retried by the next daily run.';
  ELSE
    v_status := 'green'; v_summary := v_n || ' reminder item' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' emailed in the last 24 hours; none held back.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('emails', 'Reminder emails', v_status, v_summary, v_todo, jsonb_build_object('by_channel_24h', v_json));

  -- 4. exchange rates -------------------------------------------------------------------------------------------------------
  -- Measured on the rates actually STORED, never on the job: the scheduler reports "succeeded" for a call the function refused.
  SELECT max(fetched_at) INTO v_fx FROM public.fx_rates;
  SELECT * INTO v_last FROM public.job_runs WHERE job = 'refresh-fx-rates' ORDER BY finished_at DESC LIMIT 1;
  IF v_fx IS NULL THEN
    v_status := 'red'; v_summary := 'There are no exchange rates saved at all.'; v_todo := 'Run the refresh-fx-rates function once by hand (Supabase, Edge Functions, refresh-fx-rates, Test).';
  ELSIF v_fx < now() - interval '5 days' THEN
    v_status := 'red'; v_summary := 'No exchange rate has been saved since ' || public._health_ago(v_fx) || '.'; v_todo := 'Open Supabase, Edge Functions, refresh-fx-rates, Logs. A 401 means the scheduled job is not sending its secret (docs/RUNBOOK.md, section 4): the scheduler still says it succeeded. Foreign-currency expenses keep their old rate until this works.';
  ELSIF v_fx < now() - interval '4 days' OR (v_last.id IS NOT NULL AND (NOT v_last.ok OR coalesce((v_last.counts ->> 'failed')::int, 0) > 0)) THEN
    v_status := 'amber'; v_summary := 'Exchange rates were last refreshed ' || public._health_ago(v_fx) || CASE WHEN v_last.id IS NOT NULL AND (NOT v_last.ok OR coalesce((v_last.counts ->> 'failed')::int, 0) > 0) THEN ', and the latest run had problems.' ELSE '.' END;
    v_todo := 'The refresh runs on weekdays, so a weekend gap is normal. Otherwise open Supabase, Edge Functions, refresh-fx-rates, Logs.';
  ELSE
    v_status := 'green'; v_summary := 'Exchange rates were refreshed ' || public._health_ago(v_fx) || '.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('fx', 'Exchange rates', v_status, v_summary, v_todo,
    jsonb_build_object('last_fetched_at', v_fx, 'last_run_at', v_last.finished_at, 'last_run_ok', v_last.ok, 'counts', coalesce(v_last.counts, '{}'::jsonb)));

  -- 5. assistant and receipt-reading spend ------------------------------------------------------------------------------------
  SELECT coalesce(sum(estimated_cost_usd), 0) INTO v_spend_day FROM public.ai_usage WHERE created_at >= v_day;
  SELECT coalesce(sum(estimated_cost_usd), 0) INTO v_spend_month FROM public.ai_usage WHERE created_at >= v_month;
  SELECT daily_usd, monthly_usd INTO v_cap_day, v_cap_month FROM public.ai_budget_config WHERE scope = 'site';
  v_ratio := greatest(CASE WHEN coalesce(v_cap_day, 0) > 0 THEN v_spend_day / v_cap_day ELSE 0 END, CASE WHEN coalesce(v_cap_month, 0) > 0 THEN v_spend_month / v_cap_month ELSE 0 END);
  IF v_cap_day IS NULL AND v_cap_month IS NULL THEN
    v_status := 'amber'; v_summary := 'No site-wide spend cap is set. Spent today: US$' || round(v_spend_day, 2) || '; this month: US$' || round(v_spend_month, 2) || '.'; v_todo := 'Set one: UPDATE ai_budget_config SET daily_usd = 15, monthly_usd = 150 WHERE scope = ''site'' (docs/RUNBOOK.md, AI limits).';
  ELSIF v_ratio >= 1 THEN
    v_status := 'red'; v_summary := 'The spend cap has been reached, so the assistant and receipt reading are refusing requests. Today US$' || round(v_spend_day, 2) || ' of ' || coalesce('US$' || round(v_cap_day, 2)::text, 'no daily cap') || '; this month US$' || round(v_spend_month, 2) || ' of ' || coalesce('US$' || round(v_cap_month, 2)::text, 'no monthly cap') || '.'; v_todo := 'If this is unexpected, look at the AI usage tab for what ran. To allow more, raise the cap (docs/RUNBOOK.md, AI limits). The day resets at midnight UTC.';
  ELSIF v_ratio >= 0.7 THEN
    v_status := 'amber'; v_summary := 'Spend is at ' || round(v_ratio * 100) || '% of a cap. Today US$' || round(v_spend_day, 2) || '; this month US$' || round(v_spend_month, 2) || '.'; v_todo := 'Look at the AI usage tab to see what is using it.';
  ELSE
    v_status := 'green'; v_summary := 'Today US$' || round(v_spend_day, 2) || ' of ' || coalesce('US$' || round(v_cap_day, 2)::text, 'no cap') || '; this month US$' || round(v_spend_month, 2) || ' of ' || coalesce('US$' || round(v_cap_month, 2)::text, 'no cap') || '.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('ai_spend', 'Assistant spend', v_status, v_summary, v_todo,
    jsonb_build_object('today_usd', round(v_spend_day, 4), 'month_usd', round(v_spend_month, 4), 'daily_cap_usd', v_cap_day, 'monthly_cap_usd', v_cap_month,
      'last_logged_call_at', (SELECT max(created_at) FROM public.ai_usage), 'calls_30d', (SELECT count(*) FROM public.ai_usage WHERE created_at >= now() - interval '30 days')));   -- the two figures answer "is usage logging recording at all?" (finding AI-16)

  -- 6. things that look stuck ---------------------------------------------------------------------------------------------------
  SELECT count(*) INTO v_n FROM public.ai_budget_reservations WHERE status = 'reserved' AND created_at < now() - interval '15 minutes';
  SELECT count(*) INTO v_m FROM public.chat_actions WHERE status = 'executing' AND started_at < now() - interval '10 minutes';
  SELECT count(*) INTO v_k FROM public.trip_participants WHERE waitlist_offer_expires_at IS NOT NULL AND waitlist_offer_expires_at < now() - interval '2 hours' AND active;
  v_json := jsonb_build_object('spend_reservations_open', v_n, 'assistant_actions_stuck', v_m, 'expired_place_offers', v_k, 'open_reservations_now', (SELECT count(*) FROM public.ai_budget_reservations WHERE status = 'reserved'));
  SELECT count(*) INTO v_n FROM public.expenses WHERE claims_sent_at IS NOT NULL AND claims_closed_at IS NULL AND claim_deadline IS NOT NULL AND claim_deadline < now() - interval '2 days';
  v_json := v_json || jsonb_build_object('receipts_open_past_deadline', v_n);
  IF (v_json ->> 'spend_reservations_open')::int + v_m + v_k + v_n = 0 THEN
    v_status := 'green'; v_summary := 'Nothing looks stuck.'; v_todo := 'Nothing to do.';
  ELSE
    v_status := 'amber';
    v_summary := concat_ws('; ',
      CASE WHEN v_k > 0 THEN v_k || ' held place' || CASE WHEN v_k = 1 THEN '' ELSE 's' END || ' offered to someone on the waiting list whose time ran out and was not cleared' END,
      CASE WHEN v_m > 0 THEN v_m || ' assistant action' || CASE WHEN v_m = 1 THEN '' ELSE 's' END || ' still saying "working" after 10 minutes' END,
      CASE WHEN v_n > 0 THEN v_n || ' receipt' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' still open for claims two days after the deadline' END,
      CASE WHEN (v_json ->> 'spend_reservations_open')::int > 0 THEN (v_json ->> 'spend_reservations_open') || ' spend hold' || CASE WHEN (v_json ->> 'spend_reservations_open') = '1' THEN '' ELSE 's' END || ' on the assistant budget not released after 15 minutes' END) || '.';
    v_todo := 'Places and receipts are cleared by the next daily run: if they are still here tomorrow, check the Daily reminders card. Assistant actions and spend holds clear themselves; if they stay, check the trip-chat function logs.';
  END IF;
  v_checks := v_checks || public._health_check('stuck', 'Stuck items', v_status, v_summary, v_todo, v_json);

  -- 7. money integrity (counts only; the full list is supabase/checks/money_integrity.sql) ------------------------------------------
  SELECT coalesce(jsonb_object_agg(problem, n), '{}'::jsonb) INTO v_json
  FROM (
    SELECT CASE WHEN a.split_count = 0 AND a.line_item_count = 0 THEN 'no_splits_or_lines'
                WHEN abs(round((a.amount - a.split_sum) * a.unit)) > 1 THEN 'splits_do_not_add_up'
                ELSE 'splits_off_by_rounding' END AS problem, count(*) AS n
    FROM (
      SELECT e.id, e.amount,
             (CASE WHEN upper(e.currency) IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') THEN 1
                   WHEN upper(e.currency) IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 1000
                   WHEN upper(e.currency) IN ('CLF','UYW') THEN 10000 ELSE 100 END)::numeric AS unit,
             (SELECT coalesce(sum(s.amount), 0) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_sum,
             (SELECT count(*) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_count,
             (SELECT count(*) FROM public.expense_line_items li WHERE li.expense_id = e.id) AS line_item_count
      FROM public.expenses e
      WHERE NOT (coalesce(e.ai_parsed, false) AND e.status IS NOT NULL AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id))
    ) a
    WHERE a.split_count = 0 AND a.line_item_count = 0 OR round((a.amount - a.split_sum) * a.unit) <> 0
    GROUP BY 1
  ) p;
  v_n := coalesce((v_json ->> 'splits_do_not_add_up')::bigint, 0);
  v_m := coalesce((v_json ->> 'no_splits_or_lines')::bigint, 0);
  v_k := coalesce((v_json ->> 'splits_off_by_rounding')::bigint, 0);
  IF v_n > 0 THEN
    v_status := 'red'; v_summary := v_n || ' expense' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ' where the shares do not add up to the amount.'; v_todo := 'Run supabase/checks/money_integrity.sql in the Supabase SQL editor to see which ones, then fix them with the people on that trip before anyone settles up.';
  ELSIF v_m > 0 THEN
    v_status := 'amber'; v_summary := v_m || ' expense' || CASE WHEN v_m = 1 THEN ' has' ELSE 's have' END || ' nobody sharing the cost.'; v_todo := 'Run supabase/checks/money_integrity.sql to see which, and ask the person who added it to choose who shares it.';
  ELSIF v_k > 0 THEN
    v_status := 'green'; v_summary := 'Every expense adds up (' || v_k || ' differ by a penny from rounding, which is fine).'; v_todo := 'Nothing to do.';
  ELSE
    v_status := 'green'; v_summary := 'Every expense adds up.'; v_todo := 'Nothing to do.';
  END IF;
  v_checks := v_checks || public._health_check('money', 'Money adds up', v_status, v_summary, v_todo, v_json);

  -- 8. database surface drift (counts only; the full list is supabase/checks/api_surface.sql) -------------------------------------------
  SELECT count(*) INTO v_n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
     AND EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x WHERE x.grantee = 0 AND x.privilege_type = 'EXECUTE');
  SELECT count(*), coalesce(string_agg(p.proname, ', ' ORDER BY p.proname), '') INTO v_m, v_cron_bad FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
     AND has_function_privilege('anon', p.oid, 'EXECUTE') AND NOT (p.proname = ANY (v_allowed_anon));
  SELECT count(*) INTO v_k FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity;
  v_json := jsonb_build_object('functions_open_to_everyone', v_n, 'functions_open_to_signed_out_beyond_the_list', v_m, 'tables_without_row_security', v_k);
  IF v_n + v_m + v_k = 0 THEN
    v_status := 'green'; v_summary := 'The database''s doors are as designed: signed-out visitors can only use the sign-up and uptime functions, and every table is protected.'; v_todo := 'Nothing to do.';
  ELSE
    v_status := 'red';
    v_summary := concat_ws('; ',
      CASE WHEN v_n > 0 THEN v_n || ' function' || CASE WHEN v_n = 1 THEN ' is' ELSE 's are' END || ' open to everyone' END,
      CASE WHEN v_m > 0 THEN v_m || ' function' || CASE WHEN v_m = 1 THEN '' ELSE 's' END || ' open to signed-out visitors beyond the sign-up list (' || left(v_cron_bad, 120) || ')' END,
      CASE WHEN v_k > 0 THEN v_k || ' table' || CASE WHEN v_k = 1 THEN ' has' ELSE 's have' END || ' row protection switched off' END) || '.';
    v_todo := 'Run supabase/checks/api_surface.sql in the SQL editor for the exact names. If you did not add them, close them (REVOKE EXECUTE ... FROM PUBLIC, anon, or ENABLE ROW LEVEL SECURITY) and tell whoever made the last change.';
  END IF;
  v_checks := v_checks || public._health_check('surface', 'Database doors', v_status, v_summary, v_todo, v_json);

  RETURN jsonb_build_object(
    'generated_at', now(),
    'overall', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_checks) c WHERE c ->> 'status' = 'red') THEN 'red'
                    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_checks) c WHERE c ->> 'status' = 'amber') THEN 'amber' ELSE 'green' END,
    'checks', v_checks
  );
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants. health_ping is the only function this migration opens to signed-out visitors. The helpers are not callable through the API.
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public._health_ago(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._health_check(text, text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_health() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.health_ping() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_health() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.health_ping() TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
