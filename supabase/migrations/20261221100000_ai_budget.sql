SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- W1-C: edge security and AI spend. Rate limits and spend caps that a signed-in person cannot tamper with, and that parallel requests cannot overshoot.
--
-- 1. RATE LIMITS (finding SEC-1). consume_rate_limit(text, int, int) KEEPS ITS SIGNATURE, so edge functions that are already deployed keep working, but it now IGNORES both numbers. The capacity and the daily refill come
--    from the new table rate_limit_config, one row per feature (seeded with the values the functions used until now). An unknown feature raises. Before this, any signed-in person could call the function themselves with
--    capacity 1000000 and refill 1e12 and so fill their own bucket again before every AI call. Now they can only spend their own tokens (their own bucket, at the configured size).
--      * trip_chat_org is the organiser size of the same bucket as trip_chat (config column `bucket`), so existing trip_chat bucket rows keep working and an organiser and a participant do not get two buckets.
--      * The old deployed functions send their own numbers (organiser trip_chat 40): those are ignored, so until the new trip-chat is deployed an organiser's chat bucket is the participant size (30 a day, not 40).
--    The function is revoked from PUBLIC and anon; signed-in people keep EXECUTE (edge functions call it with the caller's own JWT so auth.uid() is the bucket owner).
--
-- 2. AI SPEND (findings SEC-14, AI-12). New tables ai_budget_config (the caps, in US dollars) and ai_budget_reservations (money held for a call that has started but not finished).
--    ai_budget_reserve(user, trip, feature, estimate [, organiser]) is ATOMIC: one global advisory lock serialises every reservation; inside it the money already spent today (UTC day) and this month (ai_usage.estimated_cost_usd)
--    plus every open reservation is summed, and the call is refused with a coded error (budget_user, budget_feature, budget_site). A person's or feature's cap refuses once the day's spend plus open holds has REACHED the cap (so the call in progress may finish; the person can overshoot their own cap by at most one estimate);
--    the site cap refuses when the estimate would cross it (never exceeded). Otherwise a reservation row is inserted.
--    ai_budget_settle(reservation, actual cost, tokens) closes it. The real cost still goes into ai_usage exactly as before (written BEFORE settling), so the admin spend page is unchanged. Both RPCs are service_role only.
--      * A reservation still open after 15 minutes is treated as abandoned (the function died): it is marked expired at the next reserve and by the nightly cleanup, and then stops counting.
--      * Caps live in ai_budget_config: site 15/day and 150/month; one person 3/day as an organiser, 1.5/day otherwise (all AI features together); per feature and person: parse_receipt 1.00/day, ingest 0.50, nudge_draft 0.20,
--        reorganize 1.00. Tune with one UPDATE; set a cap to 1e6 to take it out of play. A NULL cap means "no cap on that dimension". A missing site or user row refuses (fail closed).
--      * ai_usage itself is NOT changed.
--
-- 3. PUBLIC-LINK COUNTERS (finding SEC-20). payment_confirm_rate_hit and receipt_claim_rate_hit lose their per-call "DELETE every old row" (a full-table delete on every public request); the purge cron of W1-B (20261221090000)
--    now deletes old rows. Apply that migration first, or these two small tables only grow.
--
-- ADDITIVE AND RE-RUNNABLE: CREATE ... IF NOT EXISTS, seeds with ON CONFLICT DO NOTHING (a re-run never overwrites a cap someone tuned), CREATE OR REPLACE, idempotent REVOKE/GRANT.
-- ROLLBACK: take the caps out of play with  UPDATE ai_budget_config SET daily_usd = 1000000, monthly_usd = NULL;  and redeploy the previous edge function versions. To restore the old (tamperable) consume_rate_limit, re-run its CREATE OR REPLACE
-- from supabase/migrations/20260706153414_v2_additions.sql (lines 473-522) and re-grant; nothing here is destructive, the new tables can stay.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  IF to_regclass('public.users') IS NULL OR to_regclass('public.trips') IS NULL OR to_regclass('public.rate_limits') IS NULL OR to_regclass('public.ai_usage') IS NULL THEN
    RAISE EXCEPTION 'ai budget migration: users / trips / rate_limits / ai_usage are missing; this is not the expected database';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('rate_limits', 'user_id'), ('rate_limits', 'feature'), ('rate_limits', 'tokens'), ('rate_limits', 'last_refill'),
      ('ai_usage', 'user_id'), ('ai_usage', 'function_name'), ('ai_usage', 'estimated_cost_usd'), ('ai_usage', 'created_at')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'ai budget migration: expected columns are missing: %', v_missing;
  END IF;
  IF to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'ai budget migration: public.is_trip_organizer(uuid, uuid) is missing';
  END IF;
  IF to_regclass('public.rate_limit_config') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'rate_limit_config' AND column_name = 'refill_per_day') THEN
    RAISE EXCEPTION 'ai budget migration: public.rate_limit_config already exists with a different shape; inspect it before applying';
  END IF;
  IF to_regclass('public.ai_budget_config') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ai_budget_config' AND column_name = 'monthly_usd') THEN
    RAISE EXCEPTION 'ai budget migration: public.ai_budget_config already exists with a different shape; inspect it before applying';
  END IF;
  IF to_regclass('public.ai_budget_reservations') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ai_budget_reservations' AND column_name = 'estimate_usd') THEN
    RAISE EXCEPTION 'ai budget migration: public.ai_budget_reservations already exists with a different shape; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables (RLS on, no policy, no client privilege: only the service role and the SECURITY DEFINER functions below touch them)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_config (
  feature text PRIMARY KEY,
  capacity integer NOT NULL CHECK (capacity >= 1),
  refill_per_day integer NOT NULL CHECK (refill_per_day >= 1),
  bucket text NULL   -- the rate_limits.feature row that holds the tokens; NULL = the feature itself
);
CREATE TABLE IF NOT EXISTS public.ai_budget_config (
  scope text PRIMARY KEY,
  daily_usd numeric(12,4) NULL CHECK (daily_usd IS NULL OR daily_usd >= 0),
  monthly_usd numeric(12,4) NULL CHECK (monthly_usd IS NULL OR monthly_usd >= 0)
);
CREATE TABLE IF NOT EXISTS public.ai_budget_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  trip_id uuid NULL REFERENCES public.trips(id) ON DELETE SET NULL,
  feature text NOT NULL,
  estimate_usd numeric(10,6) NOT NULL CHECK (estimate_usd > 0),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'settled', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz NULL,
  settled_usd numeric(10,6) NULL,
  input_tokens integer NULL,
  output_tokens integer NULL
);
CREATE INDEX IF NOT EXISTS ai_budget_reservations_open_idx ON public.ai_budget_reservations (created_at) WHERE status = 'reserved';
CREATE INDEX IF NOT EXISTS ai_budget_reservations_user_idx ON public.ai_budget_reservations (user_id);

ALTER TABLE public.rate_limit_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_budget_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_budget_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_config, public.ai_budget_config, public.ai_budget_reservations FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_config, public.ai_budget_config, public.ai_budget_reservations TO service_role;

-- Seeds: today's values, so nothing changes for anyone at apply time (a re-run never overwrites a tuned value).
INSERT INTO public.rate_limit_config (feature, capacity, refill_per_day, bucket) VALUES
  ('parse_receipt', 20, 20, NULL),
  ('trip_chat', 30, 30, NULL),
  ('trip_chat_org', 40, 40, 'trip_chat'),
  ('ingest', 10, 10, NULL),
  ('nudge_draft', 20, 20, NULL),
  ('reorganize', 5, 5, NULL),
  ('payment_notice', 60, 60, NULL),
  ('receipt_notice', 60, 60, NULL)
ON CONFLICT (feature) DO NOTHING;
INSERT INTO public.ai_budget_config (scope, daily_usd, monthly_usd) VALUES
  ('site', 15, 150),
  ('user:organizer', 3, NULL),
  ('user:participant', 1.5, NULL),
  ('feature:parse_receipt', 1, NULL),
  ('feature:ingest', 0.5, NULL),
  ('feature:nudge_draft', 0.2, NULL),
  ('feature:reorganize', 1, NULL)
ON CONFLICT (scope) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------------------------
-- consume_rate_limit: same name, same arguments, same token-bucket maths; the numbers now come from rate_limit_config
-- (live body: functions-readable.sql, the arguments p_capacity and p_refill_per_day are kept only so old callers still work)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_feature text, p_capacity integer, p_refill_per_day integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamptz := now();
  v_cfg public.rate_limit_config%ROWTYPE;
  v_bucket text;
  v_row public.rate_limits%ROWTYPE;
  v_elapsed_days double precision;
  v_refilled_tokens numeric;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'consume_rate_limit requires an authenticated user';
  END IF;

  -- The size of the bucket is OURS: p_capacity and p_refill_per_day are ignored.
  SELECT * INTO v_cfg FROM public.rate_limit_config WHERE feature = p_feature;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'consume_rate_limit: unknown feature' USING ERRCODE = '22023';
  END IF;
  v_bucket := coalesce(v_cfg.bucket, v_cfg.feature);

  -- Lock (or create) this user+feature's bucket row for the duration of the transaction so concurrent requests serialize instead of racing.
  INSERT INTO public.rate_limits (user_id, feature, tokens, last_refill)
  VALUES (v_user_id, v_bucket, v_cfg.capacity, v_now)
  ON CONFLICT (user_id, feature) DO NOTHING;

  SELECT * INTO v_row
  FROM public.rate_limits
  WHERE user_id = v_user_id AND feature = v_bucket
  FOR UPDATE;

  -- Refill proportionally to elapsed time since last refill, capped at the configured capacity (this also pulls a bucket someone inflated back down).
  v_elapsed_days := GREATEST(EXTRACT(EPOCH FROM (v_now - v_row.last_refill)) / 86400.0, 0);
  v_refilled_tokens := LEAST(v_cfg.capacity, v_row.tokens + v_elapsed_days * v_cfg.refill_per_day);

  IF v_refilled_tokens < 1 THEN
    -- Not enough tokens: persist the refill amount (so partial refill isn't lost) but do not consume, and report failure.
    UPDATE public.rate_limits
    SET tokens = v_refilled_tokens, last_refill = v_now
    WHERE user_id = v_user_id AND feature = v_bucket;
    RETURN false;
  END IF;

  UPDATE public.rate_limits
  SET tokens = v_refilled_tokens - 1, last_refill = v_now
  WHERE user_id = v_user_id AND feature = v_bucket;

  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_rate_limit(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(text, integer, integer) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- ai_budget_reserve / ai_budget_settle / ai_budget_expire_stale
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_budget_reserve(p_user_id uuid, p_trip_id uuid, p_feature text, p_estimate_usd numeric, p_organiser boolean DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_fn text;
  v_org boolean;
  v_day timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_month timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_site public.ai_budget_config%ROWTYPE;
  v_usr public.ai_budget_config%ROWTYPE;
  v_feat public.ai_budget_config%ROWTYPE;
  v_site_day numeric; v_site_month numeric; v_user_day numeric; v_feat_day numeric;
  v_open_site_day numeric; v_open_site_month numeric; v_open_user_day numeric; v_open_feat_day numeric;
  v_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_feature IS NULL OR p_estimate_usd IS NULL OR p_estimate_usd <= 0 OR p_estimate_usd > 2 THEN
    RAISE EXCEPTION 'budget_bad_request' USING ERRCODE = '22023';
  END IF;
  v_fn := CASE p_feature
    WHEN 'trip_chat' THEN 'trip-chat' WHEN 'parse_receipt' THEN 'parse-receipt' WHEN 'ingest' THEN 'ingest'
    WHEN 'nudge_draft' THEN 'nudge-draft' WHEN 'reorganize' THEN 'reorganize-plan' ELSE NULL END;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'budget_bad_request' USING ERRCODE = '22023';
  END IF;

  -- ONE lock for every reservation on the site: the sums below and the insert are a single atomic step, so parallel requests cannot all see "nothing spent yet".
  PERFORM pg_advisory_xact_lock(hashtext('ai_budget_site'));

  -- A reservation open for 15 minutes belongs to a call that died: stop counting it (its real cost, if any, is in ai_usage).
  UPDATE public.ai_budget_reservations SET status = 'expired', settled_at = now() WHERE status = 'reserved' AND created_at < now() - interval '15 minutes';

  v_org := coalesce(p_organiser, p_trip_id IS NOT NULL AND public.is_trip_organizer(p_trip_id, p_user_id), false);
  SELECT * INTO v_site FROM public.ai_budget_config WHERE scope = 'site';
  IF NOT FOUND THEN RAISE EXCEPTION 'budget_config' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_usr FROM public.ai_budget_config WHERE scope = CASE WHEN v_org THEN 'user:organizer' ELSE 'user:participant' END;
  IF NOT FOUND THEN RAISE EXCEPTION 'budget_config' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_feat FROM public.ai_budget_config WHERE scope = 'feature:' || p_feature;   -- none = no per-feature cap

  SELECT coalesce(sum(u.estimated_cost_usd) FILTER (WHERE u.created_at >= v_day), 0),
         coalesce(sum(u.estimated_cost_usd), 0),
         coalesce(sum(u.estimated_cost_usd) FILTER (WHERE u.created_at >= v_day AND u.user_id = p_user_id), 0),
         coalesce(sum(u.estimated_cost_usd) FILTER (WHERE u.created_at >= v_day AND u.user_id = p_user_id AND u.function_name = v_fn), 0)
    INTO v_site_day, v_site_month, v_user_day, v_feat_day
    FROM public.ai_usage u WHERE u.created_at >= v_month;
  SELECT coalesce(sum(r.estimate_usd) FILTER (WHERE r.created_at >= v_day), 0),
         coalesce(sum(r.estimate_usd), 0),
         coalesce(sum(r.estimate_usd) FILTER (WHERE r.created_at >= v_day AND r.user_id = p_user_id), 0),
         coalesce(sum(r.estimate_usd) FILTER (WHERE r.created_at >= v_day AND r.user_id = p_user_id AND r.feature = p_feature), 0)
    INTO v_open_site_day, v_open_site_month, v_open_user_day, v_open_feat_day
    FROM public.ai_budget_reservations r WHERE r.status = 'reserved';

  -- A PERSON's and a FEATURE's cap mean "you may START a call while what you have spent today plus what you have on hold is still below the cap", so a person can really reach the cap
  -- (a 0.60 chat hold against a 1.50 cap would otherwise stop them at 0.90). The last call may overshoot their own cap by at most one estimate. The SITE cap below stays strict, estimate
  -- included: it is the hard money limit and is never exceeded.
  IF v_usr.daily_usd IS NOT NULL AND v_user_day + v_open_user_day >= v_usr.daily_usd THEN
    RAISE EXCEPTION 'budget_user' USING ERRCODE = 'P0001';
  END IF;
  IF v_feat.daily_usd IS NOT NULL AND v_feat_day + v_open_feat_day >= v_feat.daily_usd THEN
    RAISE EXCEPTION 'budget_feature' USING ERRCODE = 'P0001';
  END IF;
  IF (v_site.daily_usd IS NOT NULL AND v_site_day + v_open_site_day + p_estimate_usd > v_site.daily_usd)
     OR (v_site.monthly_usd IS NOT NULL AND v_site_month + v_open_site_month + p_estimate_usd > v_site.monthly_usd) THEN
    RAISE EXCEPTION 'budget_site' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.ai_budget_reservations (user_id, trip_id, feature, estimate_usd) VALUES (p_user_id, p_trip_id, p_feature, p_estimate_usd) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ai_budget_settle(p_reservation uuid, p_cost_usd numeric, p_input_tokens integer, p_output_tokens integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
  END IF;
  IF p_reservation IS NULL THEN RETURN false; END IF;
  -- Close the reservation (an expired one can still be closed by a call that finished late). The real cost is in ai_usage, written by the caller before this.
  UPDATE public.ai_budget_reservations
     SET status = 'settled', settled_at = now(), settled_usd = greatest(0, coalesce(p_cost_usd, 0)), input_tokens = p_input_tokens, output_tokens = p_output_tokens
   WHERE id = p_reservation AND status IN ('reserved', 'expired');
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.ai_budget_expire_stale()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.ai_budget_reservations SET status = 'expired', settled_at = now() WHERE status = 'reserved' AND created_at < now() - interval '15 minutes';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  DELETE FROM public.ai_budget_reservations WHERE status <> 'reserved' AND created_at < now() - interval '60 days';
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.ai_budget_reserve(uuid, uuid, text, numeric, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_budget_settle(uuid, numeric, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_budget_expire_stale() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_budget_reserve(uuid, uuid, text, numeric, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_budget_settle(uuid, numeric, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_budget_expire_stale() TO service_role;

-- Nightly cleanup (03:20 UTC), only where pg_cron exists.
DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ai-budget-expire') THEN
      PERFORM cron.unschedule('ai-budget-expire');
    END IF;
    PERFORM cron.schedule('ai-budget-expire', '20 3 * * *', 'SELECT public.ai_budget_expire_stale()');
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Public-link counters: no full-table DELETE on every public request (W1-B's purge cron deletes old rows)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.payment_confirm_rate_limits') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.payment_confirm_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
       RETURNS boolean
       LANGUAGE plpgsql
       SECURITY DEFINER
       SET search_path TO 'public', 'pg_temp'
      AS $g$
      DECLARE v_hits integer;
      BEGIN
        IF auth.role() IS DISTINCT FROM 'service_role' THEN
          RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
        END IF;
        INSERT INTO public.payment_confirm_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
        ON CONFLICT (key) DO UPDATE
          SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
              window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
        RETURNING hits INTO v_hits;
        RETURN v_hits <= p_limit;
      END $g$
    $fn$;
    REVOKE ALL ON FUNCTION public.payment_confirm_rate_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.payment_confirm_rate_hit(text, integer, integer) TO service_role;
  END IF;
  IF to_regclass('public.receipt_claim_rate_limits') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.receipt_claim_rate_hit(p_key text, p_limit integer, p_window_seconds integer)
       RETURNS boolean
       LANGUAGE plpgsql
       SECURITY DEFINER
       SET search_path TO 'public', 'pg_temp'
      AS $g$
      DECLARE
        v_hits integer;
      BEGIN
        IF auth.role() IS DISTINCT FROM 'service_role' THEN
          RAISE EXCEPTION 'service role only' USING ERRCODE = '42501';
        END IF;
        INSERT INTO public.receipt_claim_rate_limits AS r (key, window_start, hits) VALUES (p_key, now(), 1)
        ON CONFLICT (key) DO UPDATE
          SET hits = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE r.hits + 1 END,
              window_start = CASE WHEN r.window_start < now() - make_interval(secs => p_window_seconds) THEN now() ELSE r.window_start END
        RETURNING hits INTO v_hits;
        RETURN v_hits <= p_limit;
      END
      $g$
    $fn$;
    REVOKE ALL ON FUNCTION public.receipt_claim_rate_hit(text, integer, integer) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.receipt_claim_rate_hit(text, integer, integer) TO service_role;
  END IF;
END
$$;

COMMENT ON TABLE public.rate_limit_config IS 'Size of each per-person daily token bucket used by consume_rate_limit (the function ignores the numbers a caller sends). Tune with UPDATE.';
COMMENT ON TABLE public.ai_budget_config IS 'US-dollar caps for AI spend: scope site | user:organizer | user:participant | feature:<name>. NULL = no cap on that dimension; 1000000 takes a cap out of play.';
COMMENT ON TABLE public.ai_budget_reservations IS 'Money held for an AI call that has started and not finished. Counts against the caps while status = reserved; the real cost is in ai_usage.';
COMMENT ON FUNCTION public.ai_budget_reserve(uuid, uuid, text, numeric, boolean) IS 'Service role only. Atomically refuses (budget_user | budget_feature | budget_site) or reserves the estimate; returns the reservation id. p_organiser NULL = look the person up on the trip.';
COMMENT ON FUNCTION public.ai_budget_settle(uuid, numeric, integer, integer) IS 'Service role only. Closes a reservation after the model call (write the real cost to ai_usage first).';

NOTIFY pgrst, 'reload schema';
