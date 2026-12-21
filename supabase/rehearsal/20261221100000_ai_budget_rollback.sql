-- ROLLBACK of 20261221100000_ai_budget.sql. Puts back the three function bodies that were live on 2026-12-21 (verbatim from the live dump: consume_rate_limit takes its numbers from the caller again,
-- the two public-link counters delete old rows on every call again), removes the spend functions and the nightly expiry job. Paste as ONE batch. The rate-limit and budget TABLES are kept (nothing reads
-- them once the functions are gone); a block at the end can drop them. Grants are NOT touched: the three bodies keep the grants the API surface migration (B) gave them.
-- Roll the AI edge functions back FIRST (they call ai_budget_reserve; without it every assistant request is refused), then run this.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $rb$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ai-budget-expire') THEN
    PERFORM cron.unschedule('ai-budget-expire');
  END IF;
END
$rb$;

DROP FUNCTION IF EXISTS public.ai_budget_reserve(uuid, uuid, text, numeric, boolean);
DROP FUNCTION IF EXISTS public.ai_budget_settle(uuid, numeric, integer, integer);
DROP FUNCTION IF EXISTS public.ai_budget_expire_stale();

-- the live bodies from before the migration
CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_row public.rate_limits%ROWTYPE;
  v_elapsed_days double precision;
  v_refilled_tokens numeric;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'consume_rate_limit requires an authenticated user';
  END IF;

  -- Lock (or create) this user+feature's bucket row for the duration of the
  -- transaction so concurrent requests serialize instead of racing.
  INSERT INTO public.rate_limits (user_id, feature, tokens, last_refill)
  VALUES (v_user_id, p_feature, p_capacity, v_now)
  ON CONFLICT (user_id, feature) DO NOTHING;

  SELECT * INTO v_row
  FROM public.rate_limits
  WHERE user_id = v_user_id AND feature = p_feature
  FOR UPDATE;

  -- Refill proportionally to elapsed time since last refill, capped at capacity.
  v_elapsed_days := GREATEST(EXTRACT(EPOCH FROM (v_now - v_row.last_refill)) / 86400.0, 0);
  v_refilled_tokens := LEAST(p_capacity, v_row.tokens + v_elapsed_days * p_refill_per_day);

  IF v_refilled_tokens < 1 THEN
    -- Not enough tokens: persist the refill amount (so partial refill isn't
    -- lost) but do not consume, and report failure.
    UPDATE public.rate_limits
    SET tokens = v_refilled_tokens, last_refill = v_now
    WHERE user_id = v_user_id AND feature = p_feature;
    RETURN false;
  END IF;

  UPDATE public.rate_limits
  SET tokens = v_refilled_tokens - 1, last_refill = v_now
  WHERE user_id = v_user_id AND feature = p_feature;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.payment_confirm_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_hits integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.payment_confirm_rate_limits WHERE window_start < now() - interval '1 day';
  INSERT INTO public.payment_confirm_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
    SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
        window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END $function$;

CREATE OR REPLACE FUNCTION public.receipt_claim_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_hits integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.receipt_claim_rate_limits WHERE window_start < now() - interval '1 day';
  INSERT INTO public.receipt_claim_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
  ON CONFLICT (key) DO UPDATE
    SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
        window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits INTO v_hits;
  RETURN v_hits <= p_limit;
END
$function$;

-- OPTIONAL, ONLY IF YOU ALSO WANT THE CAPS AND ANY OPEN RESERVATIONS GONE (a re-apply of the migration re-seeds the caps with their defaults; tuned values would be lost). Remove the leading dashes:
-- DROP TABLE IF EXISTS public.ai_budget_reservations;
-- DROP TABLE IF EXISTS public.ai_budget_config;
-- DROP TABLE IF EXISTS public.rate_limit_config;

NOTIFY pgrst, 'reload schema';
COMMIT;
