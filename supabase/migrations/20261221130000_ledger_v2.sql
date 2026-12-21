SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Ledger v2 (work package W1-D): ONE ledger rule in the database, and a freeze that can only commit a correct, complete ledger.
--
-- THE RULE (identical in src/lib/money/ledger.ts, its edge mirror supabase/functions/_shared/money/ledger.ts and here; proven against the same
-- JSON corpus, supabase/functions/_shared/money/ledgerParityCases.json, by vitest, Deno and the pglite part 92_ledger.mjs):
--   1. own minor units   = round(amount x 10^exponent(currency))                          (numeric round = half away from zero)
--   2. base minor units  = round(own minor x rate x 10^exponent(base) / 10^exponent(own)) (exact numeric; rate = 1 in the base currency)
--   3. a PLAIN expense: the payer is credited the base total and the SAME total is shared over the split rows by largest remainder, weighted by
--      each person's own-currency minor amounts (a person's rows are added first; equal remainders go to the smaller user_id, compared as text
--      in byte order). No weight at all (no rows): the payer carries it. So the shares add up to the total exactly, whatever the rate.
--   4. an ITEMISED receipt: each claim is converted on its own, the payer owes the difference to the total ("pending"). Unchanged.
--   5. payments: only confirmed (or status-less) rows in the trip's base currency. Carryovers in the base currency count as reversed payments.
--   6. an expense in another currency with no rate is left out and COUNTED (missing_rate_count), never zeroed silently.
-- Every trip's ledger therefore sums to exactly zero.
--
-- WHAT THIS MIGRATION DOES
--   * trip_ledger_minor(trip)       NEW. One row per person in the money: net_minor (bigint) and missing_rate_count. service_role only.
--   * trip_participant_balance_minor(trip, user)  becomes a thin wrapper over it (same signature and result columns). It used to read a float-like
--                                    sum that disagreed with the app (no pending bucket, split rounded one by one): BUG-MONEY-10. The "remove a person"
--                                    guard is its only user.
--   * freeze_settlements(...)       v3, same signature, everything it did before plus: refuses with hint 'missing_rates' while an expense in
--                                    another currency has no rate; refuses a snapshot of 200 kB or more; suggestions must be in the trip currency and
--                                    are rounded to the currency's own decimals (3 for KWD, 0 for JPY: BUG-MONEY-08); and it RECOMPUTES the ledger and
--                                    refuses with hint 'stale_ledger' unless the suggested payments (plus payments already marked paid) settle every
--                                    person to within a tolerance T. T is ONE minor unit for everybody (a floor: a trip in a single currency can still be a penny out
--                                    because the deployed client rounds a plain expense's splits one by one) PLUS one more per foreign-currency expense the
--                                    person is in. It lets the client that is deployed today through; it only decides whether to ACCEPT the client's
--                                    suggestions: the ledger the server computes is exact and is what every server-side balance reads.
--   * guard_settlement_currency     NEW trigger on settlements: a payment (insert, or a currency change) must be in the trip's base currency
--                                    (BUG-MONEY-18). Rows already there are NOT touched; the rehearsal and the pre-flight count them.
--   * guard_frozen_trip_money       NEW triggers (client roles only, like guard_frozen_expense): no carryover insert or delete, and no change of
--                                    trips.base_currency, while balances are frozen (SEC-31). Carryover currency / membership is NOT validated here: a
--                                    carryover in another currency is a deliberate, visible "not included" row in the app.
--   * apply_fx_rate(...)            NEW, service_role only: the nightly rate job writes a rate through it. One transaction under the same advisory
--                                    lock as freezing, re-checks "not frozen" and uses the CURRENT amount, so a rate can never land on a frozen trip. It also
--                                    refuses to overwrite a rate that is final ('resolved') or that the expense has carried since it was entered (second line
--                                    of defence behind the job's own candidate rule).
--
-- BACKWARD COMPATIBLE: nothing is dropped or renamed. The deployed front end freezes through the same function and signature; its suggestions pass the
--   tolerance. Old clients can still read everything. Apply order on live: after B, C, H, E (it depends on none of them).
-- ROLLBACK: supabase/rehearsal/20261221130000_ledger_v2_rollback.sql (puts the previous bodies back, drops the new triggers and functions).
-- RE-RUNNABLE: CREATE OR REPLACE, DROP TRIGGER IF EXISTS + CREATE TRIGGER, idempotent REVOKE / GRANT.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
  v_n integer;
BEGIN
  IF to_regclass('public.trips') IS NULL OR to_regclass('public.expenses') IS NULL OR to_regclass('public.expense_splits') IS NULL
     OR to_regclass('public.expense_line_items') IS NULL OR to_regclass('public.expense_item_claims') IS NULL
     OR to_regclass('public.settlements') IS NULL OR to_regclass('public.settlement_carryovers') IS NULL THEN
    RAISE EXCEPTION 'ledger v2 migration: trips / expenses / expense_splits / expense_line_items / expense_item_claims / settlements / settlement_carryovers are missing; this is not the expected database';
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('trips', 'base_currency'), ('trips', 'settlement_snapshot'),
      ('expenses', 'trip_id'), ('expenses', 'paid_by'), ('expenses', 'amount'), ('expenses', 'currency'), ('expenses', 'fx_rate'), ('expenses', 'fx_rate_date'),
      ('expenses', 'rate_source'), ('expenses', 'base_currency_amount'), ('expenses', 'ai_parsed'), ('expenses', 'status'), ('expenses', 'description'),
      ('expense_splits', 'expense_id'), ('expense_splits', 'user_id'), ('expense_splits', 'amount'), ('expense_splits', 'base_currency_amount'),
      ('expense_line_items', 'expense_id'), ('expense_item_claims', 'expense_id'), ('expense_item_claims', 'user_id'), ('expense_item_claims', 'amount_owed'),
      ('settlements', 'trip_id'), ('settlements', 'from_user_id'), ('settlements', 'to_user_id'), ('settlements', 'amount'), ('settlements', 'currency'), ('settlements', 'status'),
      ('settlement_carryovers', 'trip_id'), ('settlement_carryovers', 'from_user_id'), ('settlement_carryovers', 'to_user_id'), ('settlement_carryovers', 'amount'), ('settlement_carryovers', 'currency')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'ledger v2 migration: expected columns are missing: %', v_missing;
  END IF;
  IF to_regprocedure('public.currency_exponent(text)') IS NULL OR to_regprocedure('public.settlement_assert_can_manage(uuid,uuid)') IS NULL
     OR to_regprocedure('public._trip_unclaimed_receipts(uuid)') IS NULL OR to_regprocedure('public._trip_overclaimed_receipts(uuid)') IS NULL
     OR to_regprocedure('public.trip_participant_balance_minor(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'ledger v2 migration: currency_exponent / settlement_assert_can_manage / _trip_unclaimed_receipts / _trip_overclaimed_receipts / trip_participant_balance_minor are missing (apply the receipt claims and guard migrations first)';
  END IF;
  -- freeze_settlements must be ONE overload, and either the receipt-claims version (has the unclaimed_receipts guard) or this migration's own (re-run).
  SELECT count(*) INTO v_n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'freeze_settlements';
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'ledger v2 migration: expected exactly one freeze_settlements function, found %', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'freeze_settlements'
                   AND (prosrc LIKE '%unclaimed_receipts%' OR prosrc LIKE '%stale_ledger%')) THEN
    RAISE EXCEPTION 'ledger v2 migration: freeze_settlements is not the receipt-claims version this migration extends';
  END IF;
  -- Names this migration creates must be free or ours.
  IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'trip_ledger_minor' AND pg_get_function_identity_arguments(oid) <> 'p_trip_id uuid')
     OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'apply_fx_rate' AND pg_get_function_identity_arguments(oid) <> 'p_expense_id uuid, p_rate numeric, p_rate_date date, p_source text') THEN
    RAISE EXCEPTION 'ledger v2 migration: trip_ledger_minor / apply_fx_rate already exist with another signature';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. trip_ledger_minor: the ledger of one trip, per person, in base-currency minor units
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trip_ledger_minor(p_trip_id uuid)
RETURNS TABLE(user_id uuid, net_minor bigint, missing_rate_count integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
#variable_conflict use_column
DECLARE
  v_base text;
  v_bexp integer;
BEGIN
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF v_base IS NULL THEN
    RETURN;
  END IF;
  v_bexp := public.currency_exponent(v_base);

  RETURN QUERY
  WITH ex AS (
    -- one row per expense: own minor units, the rate (1 in the base currency, else fx_rate, which may be NULL) and the base total
    SELECT e.id AS eid, e.paid_by, e.currency, public.currency_exponent(e.currency) AS sexp,
           CASE WHEN e.currency = v_base THEN 1::numeric ELSE e.fx_rate END AS rate,
           (coalesce(e.ai_parsed, false) AND coalesce(e.status::text, '') <> ''
              AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id)) AS itemised,
           round(e.amount * power(10::numeric, public.currency_exponent(e.currency))) AS src_minor
    FROM public.expenses e
    WHERE e.trip_id = p_trip_id
  ),
  exb AS (
    SELECT ex.*, CASE WHEN ex.rate IS NOT NULL
                      THEN round(ex.src_minor * ex.rate * power(10::numeric, v_bexp) / power(10::numeric, ex.sexp)) END AS base_minor
    FROM ex
  ),
  -- plain expenses: weights per person (own minor units, never negative), rows of one person added first
  w AS (
    SELECT x.eid, x.base_minor, s.user_id AS uid, sum(greatest(round(s.amount * power(10::numeric, x.sexp)), 0)) AS w
    FROM exb x JOIN public.expense_splits s ON s.expense_id = x.eid
    WHERE NOT x.itemised AND x.base_minor IS NOT NULL
    GROUP BY x.eid, x.base_minor, s.user_id
  ),
  wp AS (SELECT w.*, sum(w.w) OVER (PARTITION BY w.eid) AS wsum FROM w WHERE w.w > 0),
  fl AS (
    SELECT wp.eid, wp.uid, wp.base_minor,
           div(abs(wp.base_minor) * wp.w, wp.wsum) AS fl,
           mod(abs(wp.base_minor) * wp.w, wp.wsum) AS rem
    FROM wp
  ),
  rk AS (
    SELECT fl.*, abs(fl.base_minor) - sum(fl.fl) OVER (PARTITION BY fl.eid) AS leftover,
           row_number() OVER (PARTITION BY fl.eid ORDER BY fl.rem DESC, fl.uid::text COLLATE "C") AS rn
    FROM fl
  ),
  shares AS (
    SELECT rk.uid, sign(rk.base_minor) * (rk.fl + CASE WHEN rk.rn <= rk.leftover THEN 1 ELSE 0 END) AS owed
    FROM rk
  ),
  -- plain expenses with no weight at all: the payer carries it
  carry AS (
    SELECT x.paid_by AS uid, x.base_minor AS owed
    FROM exb x
    WHERE NOT x.itemised AND x.base_minor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wp WHERE wp.eid = x.eid)
  ),
  -- itemised receipts: every claim converted on its own, then the payer's pending bucket (total minus what was claimed)
  cl AS (
    SELECT x.eid, c.user_id AS uid,
           round(round(c.amount_owed * power(10::numeric, x.sexp)) * x.rate * power(10::numeric, v_bexp) / power(10::numeric, x.sexp)) AS b
    FROM exb x JOIN public.expense_item_claims c ON c.expense_id = x.eid
    WHERE x.itemised AND x.base_minor IS NOT NULL
  ),
  pend AS (
    SELECT x.paid_by AS uid, x.base_minor - coalesce((SELECT sum(cl.b) FROM cl WHERE cl.eid = x.eid), 0) AS owed
    FROM exb x WHERE x.itemised AND x.base_minor IS NOT NULL
  ),
  pay AS (
    SELECT s.from_user_id AS uid, round(s.amount * power(10::numeric, v_bexp)) AS d FROM public.settlements s
     WHERE s.trip_id = p_trip_id AND coalesce(s.status, 'confirmed') NOT IN ('suggested', 'marked_paid') AND coalesce(s.currency, v_base) = v_base
    UNION ALL
    SELECT s.to_user_id, -round(s.amount * power(10::numeric, v_bexp)) FROM public.settlements s
     WHERE s.trip_id = p_trip_id AND coalesce(s.status, 'confirmed') NOT IN ('suggested', 'marked_paid') AND coalesce(s.currency, v_base) = v_base
    -- a carryover is an UNPAID debt: the creditor (to_user) is credited and the debtor (from_user) debited, the reverse of a payment
    UNION ALL
    SELECT c.to_user_id, round(c.amount * power(10::numeric, v_bexp)) FROM public.settlement_carryovers c WHERE c.trip_id = p_trip_id AND c.currency = v_base
    UNION ALL
    SELECT c.from_user_id, -round(c.amount * power(10::numeric, v_bexp)) FROM public.settlement_carryovers c WHERE c.trip_id = p_trip_id AND c.currency = v_base
  ),
  mov AS (
    SELECT x.paid_by AS uid, x.base_minor AS d, 0 AS m FROM exb x WHERE x.base_minor IS NOT NULL
    UNION ALL SELECT s.uid, -s.owed, 0 FROM shares s
    UNION ALL SELECT c.uid, -c.owed, 0 FROM carry c
    UNION ALL SELECT cl.uid, -cl.b, 0 FROM cl
    UNION ALL SELECT p.uid, -p.owed, 0 FROM pend p
    UNION ALL SELECT p.uid, p.d, 0 FROM pay p
  ),
  miss AS (
    -- the people an unconvertible expense touches, once per expense
    SELECT u.uid, count(DISTINCT u.eid)::integer AS n FROM (
      SELECT x.paid_by AS uid, x.eid FROM exb x WHERE x.rate IS NULL
      UNION ALL SELECT s.user_id, x.eid FROM exb x JOIN public.expense_splits s ON s.expense_id = x.eid WHERE x.rate IS NULL
      UNION ALL SELECT c.user_id, x.eid FROM exb x JOIN public.expense_item_claims c ON c.expense_id = x.eid WHERE x.rate IS NULL
    ) u GROUP BY u.uid
  ),
  everyone AS (SELECT m.uid FROM mov m UNION SELECT ms.uid FROM miss ms)
  SELECT e.uid, coalesce((SELECT sum(m.d) FROM mov m WHERE m.uid = e.uid), 0)::bigint, coalesce((SELECT ms.n FROM miss ms WHERE ms.uid = e.uid), 0)
  FROM everyone e
  ORDER BY e.uid;
END
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. trip_participant_balance_minor: a thin wrapper (the "remove a person" guard reads it)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trip_participant_balance_minor(p_trip_id uuid, p_user_id uuid)
RETURNS TABLE(net_minor numeric, unconvertible_expenses integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  -- On a FROZEN trip (balances frozen, everyone has settled) a few pennies of rounding drift between the old per-expense rounding and this ledger are not a balance:
  -- a person within one minor unit, plus one per expense in another currency they are in (the same tolerance freeze_settlements uses), counts as settled, so removing them is not refused
  -- for "an open balance" of 2p. An unfrozen trip, and a person outside the tolerance, are exact.
  SELECT (CASE WHEN coalesce(fz.frozen, false) AND abs(x.n) <= tol.t + 1 THEN 0 ELSE x.n END)::numeric, x.m::integer
  FROM (SELECT coalesce(max(l.net_minor), 0) AS n, coalesce(max(l.missing_rate_count), 0) AS m
          FROM public.trip_ledger_minor(p_trip_id) l WHERE l.user_id = p_user_id) x
       LEFT JOIN LATERAL (SELECT (tr.settlement_snapshot IS NOT NULL) AS frozen, tr.base_currency AS base FROM public.trips tr WHERE tr.id = p_trip_id) fz ON true
       CROSS JOIN LATERAL (SELECT count(DISTINCT y.eid) AS t FROM (
                  SELECT e.id AS eid FROM public.expenses e WHERE e.trip_id = p_trip_id AND e.paid_by = p_user_id AND e.currency IS DISTINCT FROM fz.base AND e.fx_rate IS NOT NULL
                  UNION ALL SELECT e.id FROM public.expenses e JOIN public.expense_splits sp ON sp.expense_id = e.id
                    WHERE e.trip_id = p_trip_id AND sp.user_id = p_user_id AND e.currency IS DISTINCT FROM fz.base AND e.fx_rate IS NOT NULL
                  UNION ALL SELECT e.id FROM public.expenses e JOIN public.expense_item_claims c ON c.expense_id = e.id
                    WHERE e.trip_id = p_trip_id AND c.user_id = p_user_id AND e.currency IS DISTINCT FROM fz.base AND e.fx_rate IS NOT NULL) y) tol
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. freeze_settlements v3 (the receipt-claims body, with the four additions marked ">>> ledger v2")
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.freeze_settlements(p_trip_id uuid, p_snapshot jsonb, p_suggestions jsonb, p_known_paid_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_base text;
  v_item jsonb;
  v_from uuid;
  v_to uuid;
  v_amount numeric;
  v_currency text;
  v_deleted integer;
  v_inserted integer := 0;
  v_skipped integer := 0;
  v_seen text[] := ARRAY[]::text[];
  v_key text;
  v_dup integer;
  v_exp integer;
  v_missing_n integer;
  v_missing_detail text;
  v_off_n integer;
  v_off_detail text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_trip_id IS NULL THEN
    RAISE EXCEPTION 'Trip is required' USING ERRCODE = '22023';
  END IF;

  SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002';
  END IF;
  -- Payments are rounded to the trip currency's own number of decimals (0 for JPY, 2 for GBP, 3 for KWD), never a fixed 2.
  v_exp := public.currency_exponent(v_base);

  PERFORM public.settlement_assert_can_manage(p_trip_id, v_uid);

  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object'
     OR jsonb_typeof(p_snapshot -> 'transactions') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The frozen snapshot must be an object with a transactions list' USING ERRCODE = '22023';
  END IF;
  IF p_suggestions IS NULL OR jsonb_typeof(p_suggestions) <> 'array' THEN
    RAISE EXCEPTION 'Suggested payments must be a list' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_suggestions) > 500 THEN
    RAISE EXCEPTION 'Too many suggested payments' USING ERRCODE = '22023';
  END IF;

  -- One freeze/removal per trip at a time (released at commit/rollback).
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || p_trip_id::text, 0));

  -- >>> ledger v2 (a): a snapshot is stored on the trip row and read by everyone on the trip: keep it small.
  IF pg_column_size(p_snapshot) >= 200000 THEN
    RAISE EXCEPTION 'The frozen snapshot is too large' USING ERRCODE = '22023';
  END IF;

  -- >>> ledger v2 (c): never freeze over an expense that cannot be counted. An expense in another currency with no exchange rate is
  --     left out of every balance, so the payments suggested would be wrong. DETAIL is a JSON array of {id, description} (up to 20).
  SELECT count(*) INTO v_missing_n
  FROM public.expenses e
  WHERE e.trip_id = p_trip_id AND e.currency IS DISTINCT FROM v_base AND e.fx_rate IS NULL;
  IF v_missing_n > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'description', m.description) ORDER BY m.description, m.id), '[]'::jsonb)::text
      INTO v_missing_detail
    FROM (SELECT e.id, e.description FROM public.expenses e
           WHERE e.trip_id = p_trip_id AND e.currency IS DISTINCT FROM v_base AND e.fx_rate IS NULL
           ORDER BY e.description, e.id LIMIT 20) m;
    RAISE EXCEPTION '% % no exchange rate yet. Open % and add one, then freeze.',
      v_missing_n,
      CASE WHEN v_missing_n = 1 THEN 'expense has' ELSE 'expenses have' END,
      CASE WHEN v_missing_n = 1 THEN 'it' ELSE 'them' END
      USING ERRCODE = 'P0001', HINT = 'missing_rates', DETAIL = v_missing_detail;
  END IF;
  -- <<< ledger v2 (a, c)

  -- >>> unclaimed_receipts guard (receipt_claims_v2): never freeze over unclaimed value, or over-claimed lines, on an itemised receipt.
  --     DETAIL is a JSON array of {id, description, unclaimed_minor | overclaimed_minor} (up to 20) so the client can open its dialog from it.
  DECLARE
    v_unclaimed_receipts integer;
    v_overclaimed_receipts integer;
    v_receipt_detail text;
  BEGIN
    SELECT count(*) INTO v_unclaimed_receipts FROM public._trip_unclaimed_receipts(p_trip_id);
    IF v_unclaimed_receipts > 0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.expense_id, 'description', r.description, 'unclaimed_minor', r.unclaimed_minor)
                                ORDER BY r.unclaimed_minor DESC, r.description, r.expense_id), '[]'::jsonb)::text
        INTO v_receipt_detail
      FROM (SELECT u.* FROM public._trip_unclaimed_receipts(p_trip_id) u ORDER BY u.unclaimed_minor DESC, u.description, u.expense_id LIMIT 20) r;
      RAISE EXCEPTION '% % still % unclaimed items. Share or assign the leftovers first, then freeze.',
        v_unclaimed_receipts,
        CASE WHEN v_unclaimed_receipts = 1 THEN 'receipt' ELSE 'receipts' END,
        CASE WHEN v_unclaimed_receipts = 1 THEN 'has' ELSE 'have' END
        USING ERRCODE = 'P0001', HINT = 'unclaimed_receipts', DETAIL = v_receipt_detail;
    END IF;
    SELECT count(*) INTO v_overclaimed_receipts FROM public._trip_overclaimed_receipts(p_trip_id);
    IF v_overclaimed_receipts > 0 THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.expense_id, 'description', r.description, 'overclaimed_minor', r.overclaimed_minor)
                                ORDER BY r.overclaimed_minor DESC, r.description, r.expense_id), '[]'::jsonb)::text
        INTO v_receipt_detail
      FROM (SELECT o.* FROM public._trip_overclaimed_receipts(p_trip_id) o ORDER BY o.overclaimed_minor DESC, o.description, o.expense_id LIMIT 20) r;
      RAISE EXCEPTION '% % more claimed on an item than it is worth. Share the leftovers again or fix who had what on % first, then freeze.',
        v_overclaimed_receipts,
        CASE WHEN v_overclaimed_receipts = 1 THEN 'receipt has' ELSE 'receipts have' END,
        CASE WHEN v_overclaimed_receipts = 1 THEN 'it' ELSE 'them' END
        USING ERRCODE = 'P0001', HINT = 'overclaimed_receipts', DETAIL = v_receipt_detail;
    END IF;
  END;
  -- <<< unclaimed_receipts guard

  -- 0a. Never freeze over a payment that looks recorded twice: the amounts the
  --     client computed would rest on a payment that may not be real. Same rule
  --     as the app: two non-suggested rows, same pair / amount / currency, made
  --     within 24h of each other, at least one of them still marked_paid.
  SELECT count(*) INTO v_dup
  FROM public.settlements a
  JOIN public.settlements b
    ON b.trip_id = a.trip_id AND b.id > a.id
   AND b.from_user_id = a.from_user_id AND b.to_user_id = a.to_user_id
   AND b.amount = a.amount
   AND COALESCE(b.currency, v_base) = COALESCE(a.currency, v_base)
   AND abs(extract(epoch FROM (b.created_at - a.created_at))) < 86400
  WHERE a.trip_id = p_trip_id
    AND a.status <> 'suggested' AND b.status <> 'suggested'
    AND (a.status = 'marked_paid' OR b.status = 'marked_paid');
  IF v_dup > 0 THEN
    RAISE EXCEPTION 'Some payments look recorded twice. Sort those out first (see the notice on Settle up), then freeze.'
      USING ERRCODE = 'P0001', HINT = 'duplicate_payments';
  END IF;

  -- 0b. Optimistic check: the client subtracted the marked-paid rows it saw. If
  --     any other unconfirmed payment exists now, the suggestions are stale.
  IF EXISTS (
    SELECT 1 FROM public.settlements s
     WHERE s.trip_id = p_trip_id AND s.status NOT IN ('suggested', 'confirmed')
       AND s.id <> ALL (COALESCE(p_known_paid_ids, ARRAY[]::uuid[]))
  ) THEN
    RAISE EXCEPTION 'Payments changed while you were freezing — try again'
      USING ERRCODE = 'P0001', HINT = 'stale';
  END IF;

  -- 1. Validate every suggestion BEFORE writing anything.
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_suggestions) LOOP
    IF jsonb_typeof(v_item) <> 'object'
       OR NOT (v_item ? 'from' AND v_item ? 'to' AND v_item ? 'amount') THEN
      RAISE EXCEPTION 'Each suggested payment needs from, to, amount and currency' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_from := (v_item ->> 'from')::uuid;
      v_to := (v_item ->> 'to')::uuid;
      v_amount := (v_item ->> 'amount')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'A suggested payment has an invalid person or amount' USING ERRCODE = '22023';
    END;
    v_currency := NULLIF(btrim(v_item ->> 'currency'), '');
    IF v_currency IS NULL THEN
      RAISE EXCEPTION 'A suggested payment is missing its currency' USING ERRCODE = '22023';
    END IF;
    IF v_currency IS DISTINCT FROM v_base THEN
      RAISE EXCEPTION 'A suggested payment must be in the trip currency (%)', v_base USING ERRCODE = '22023';
    END IF;
    IF v_amount IS NULL OR v_amount = 'NaN'::numeric OR v_amount IN ('Infinity'::numeric, '-Infinity'::numeric)
       OR v_amount <= 0 OR v_amount >= 1e9 OR round(v_amount, v_exp) <= 0 THEN
      RAISE EXCEPTION 'A suggested payment must have an amount above zero' USING ERRCODE = '22023';
    END IF;
    IF v_from = v_to THEN
      RAISE EXCEPTION 'A suggested payment cannot be from and to the same person' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = p_trip_id AND p.user_id = v_from)
       OR NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = p_trip_id AND p.user_id = v_to) THEN
      RAISE EXCEPTION 'A suggested payment involves someone who is not on this trip' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- >>> ledger v2 (d): recompute the ledger HERE and require the suggestions to settle it. Every person must end within a tolerance of zero:
  --     ledger net + payments already marked paid (the client counted them as sent) + the suggested payments (the payer's net goes UP,
  --     the receiver's DOWN). The tolerance T is ONE minor unit for everybody (a floor, DB-02: the deployed client rounds each plain expense's
  --     splits on its own, so even a single-currency trip can be a penny out for two people) plus one per expense in another currency the person
  --     is in. It only decides whether the client's suggestions are ACCEPTED; the ledger itself stays exact. Once the new client is out the drift
  --     is 0 and the check stays at this floor. Identical suggestions are counted once, as they are stored once (see the insert loop below).
  WITH sug AS (
    SELECT DISTINCT (i ->> 'from')::uuid AS f, (i ->> 'to')::uuid AS t, round((i ->> 'amount')::numeric * power(10::numeric, v_exp)) AS amt
    FROM jsonb_array_elements(p_suggestions) i
  ),
  delta AS (
    SELECT s.f AS uid, s.amt AS d FROM sug s
    UNION ALL SELECT s.t, -s.amt FROM sug s
    UNION ALL SELECT s.from_user_id, round(s.amount * power(10::numeric, v_exp)) FROM public.settlements s
      WHERE s.trip_id = p_trip_id AND s.status = 'marked_paid' AND coalesce(s.currency, v_base) = v_base
    UNION ALL SELECT s.to_user_id, -round(s.amount * power(10::numeric, v_exp)) FROM public.settlements s
      WHERE s.trip_id = p_trip_id AND s.status = 'marked_paid' AND coalesce(s.currency, v_base) = v_base
  ),
  people AS (SELECT l.user_id AS uid, l.net_minor::numeric AS net FROM public.trip_ledger_minor(p_trip_id) l
             UNION SELECT d.uid, 0::numeric FROM delta d WHERE d.uid NOT IN (SELECT l2.user_id FROM public.trip_ledger_minor(p_trip_id) l2)),
  tol AS (
    SELECT x.uid, count(DISTINCT x.eid) AS t FROM (
      SELECT e.paid_by AS uid, e.id AS eid FROM public.expenses e WHERE e.trip_id = p_trip_id AND e.currency IS DISTINCT FROM v_base AND e.fx_rate IS NOT NULL
      UNION ALL SELECT sp.user_id, e.id FROM public.expenses e JOIN public.expense_splits sp ON sp.expense_id = e.id
        WHERE e.trip_id = p_trip_id AND e.currency IS DISTINCT FROM v_base AND e.fx_rate IS NOT NULL
      UNION ALL SELECT c.user_id, e.id FROM public.expenses e JOIN public.expense_item_claims c ON c.expense_id = e.id
        WHERE e.trip_id = p_trip_id AND e.currency IS DISTINCT FROM v_base AND e.fx_rate IS NOT NULL) x
    GROUP BY x.uid
  ),
  fin AS (
    SELECT p.uid, p.net + coalesce((SELECT sum(d.d) FROM delta d WHERE d.uid = p.uid), 0) AS net_after, coalesce(t.t, 0) + 1 AS tol
    FROM people p LEFT JOIN tol t ON t.uid = p.uid
  )
  SELECT count(*) FILTER (WHERE abs(fin.net_after) > fin.tol),
         coalesce(jsonb_agg(jsonb_build_object('user', fin.uid, 'off_minor', fin.net_after) ORDER BY abs(fin.net_after) DESC) FILTER (WHERE abs(fin.net_after) > fin.tol), '[]'::jsonb)::text
    INTO v_off_n, v_off_detail
  FROM fin;
  IF v_off_n > 0 THEN
    RAISE EXCEPTION 'Balances changed since you opened this. Refresh and check them, then freeze again.'
      USING ERRCODE = 'P0001', HINT = 'stale_ledger', DETAIL = left(v_off_detail, 900);
  END IF;
  -- <<< ledger v2 (d)

  -- 2. Snapshot: same columns the client wrote directly before.
  UPDATE public.trips
  SET settlement_snapshot = p_snapshot,
      settlement_snapshot_at = now(),
      settlement_snapshot_by = v_uid
  WHERE id = p_trip_id;

  -- 3. Replace stale proposals. ONLY 'suggested': marked_paid / confirmed rows
  --    are real payment history and are never touched.
  DELETE FROM public.settlements WHERE trip_id = p_trip_id AND status = 'suggested';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  -- 4. Insert the new proposals, skipping only repeats WITHIN the list. An
  --    existing marked_paid row is NOT a reason to skip: the client has already
  --    subtracted it, so skipping would subtract it twice and drop a real
  --    remaining payment (stale cases are caught by p_known_paid_ids above).
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_suggestions) LOOP
    v_from := (v_item ->> 'from')::uuid;
    v_to := (v_item ->> 'to')::uuid;
    v_amount := round((v_item ->> 'amount')::numeric, v_exp);
    v_currency := btrim(v_item ->> 'currency');
    v_key := v_from::text || ':' || v_to::text || ':' || v_amount::text || ':' || v_currency;

    IF v_key = ANY (v_seen) THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;
    v_seen := v_seen || v_key;

    INSERT INTO public.settlements
      (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at)
    VALUES
      (p_trip_id, v_from, v_to, v_amount, v_currency, 'suggested', v_uid, now());
    v_inserted := v_inserted + 1;
  END LOOP;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (
    p_trip_id, v_uid, 'froze_settlement',
    jsonb_build_object('trip_id', p_trip_id),
    jsonb_build_object('transaction_count', jsonb_array_length(p_snapshot -> 'transactions'))
  );

  RETURN jsonb_build_object(
    'deleted_suggested', v_deleted,
    'inserted', v_inserted,
    'skipped_duplicates', v_skipped
  );
END;
$function$
;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Payments are in the trip's currency (BUG-MONEY-18). Rows already there stay; only new rows / a currency change are checked.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_settlement_currency()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_base text;
BEGIN
  IF NEW.currency IS NULL THEN
    RETURN NEW; -- no currency written = the trip currency (how the ledger reads it)
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.currency IS NOT DISTINCT FROM OLD.currency THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = NEW.trip_id;
  IF v_base IS NOT NULL AND NEW.currency <> v_base THEN
    RAISE EXCEPTION 'A payment must be in the trip currency (%)', v_base USING ERRCODE = '22023', HINT = 'currency';
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trigger_guard_settlement_currency ON public.settlements;
CREATE TRIGGER trigger_guard_settlement_currency
  BEFORE INSERT OR UPDATE OF currency ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_currency();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Carryovers and the base currency are part of the freeze (SEC-31). Client roles only (the service role and definer functions are not "clients").
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_frozen_trip_money()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_trip uuid;
BEGIN
  -- This function is SECURITY DEFINER (it must see the trip row whatever the caller's row policies allow), so current_user is its owner here;
  -- the caller's role is the one SET ROLE chose (PostgREST does that for every request), which current_setting('role') still reports.
  -- Known limit: because of that, a SECURITY DEFINER function that a signed-in person calls and that writes a carryover or the base currency is treated as a client too; none does today.
  IF coalesce(current_setting('role', true), '') NOT IN ('authenticated', 'anon') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_TABLE_NAME = 'trips' THEN
    IF NEW.base_currency IS DISTINCT FROM OLD.base_currency AND OLD.settlement_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'Balances are frozen, so the trip currency cannot change. Unfreeze them first.' USING ERRCODE = 'P0001', HINT = 'frozen';
    END IF;
    RETURN NEW;
  END IF;
  v_trip := CASE WHEN TG_OP = 'DELETE' THEN OLD.trip_id ELSE NEW.trip_id END;
  IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_trip AND t.settlement_snapshot IS NOT NULL) THEN
    RAISE EXCEPTION 'Balances are frozen, so balances carried over from other trips cannot change. Unfreeze them first.' USING ERRCODE = 'P0001', HINT = 'frozen';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$fn$;

DROP TRIGGER IF EXISTS trigger_guard_frozen_carryover ON public.settlement_carryovers;
CREATE TRIGGER trigger_guard_frozen_carryover
  BEFORE INSERT OR DELETE ON public.settlement_carryovers
  FOR EACH ROW EXECUTE FUNCTION public.guard_frozen_trip_money();

DROP TRIGGER IF EXISTS trigger_guard_frozen_base_currency ON public.trips;
CREATE TRIGGER trigger_guard_frozen_base_currency
  BEFORE UPDATE OF base_currency ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.guard_frozen_trip_money();

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. apply_fx_rate: the only way the nightly job writes a rate (SEC-24, BUG-MONEY-09)
-- ---------------------------------------------------------------------------------------------------------------------
-- Writes the same columns the job always wrote (the expense's rate, rate date, source and base amount, and every split's base amount), but in one
-- transaction under the freeze lock, re-checking "not frozen" and using the amount as it is NOW. It never changes a rate someone typed in by hand
-- (rate_source 'manual'), a rate that is final ('resolved') or one the expense has carried since it was entered ('open_er_api', or any rate with no source), and never touches an
-- expense in the trip's own currency. It fills a missing rate and replaces only a provisional one ('latest') or a recent day-rate ('frankfurter', 'historical').
-- Returns {updated, reason}; reason is null when updated, else 'not_found' | 'base_currency' | 'frozen' | 'manual' | 'final'.
-- p_source: frankfurter | open_er_api | latest | historical | resolved.
CREATE OR REPLACE FUNCTION public.apply_fx_rate(p_expense_id uuid, p_rate numeric, p_rate_date date, p_source text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_trip uuid;
  v_cur text;
  v_base text;
  v_src text;
  v_frozen boolean;
  v_id uuid;
BEGIN
  IF p_rate IS NULL OR p_rate <= 0 OR p_rate >= 1e9 THEN
    RAISE EXCEPTION 'The exchange rate must be above zero' USING ERRCODE = '22023';
  END IF;
  IF p_rate_date IS NULL THEN
    RAISE EXCEPTION 'The exchange rate needs a date' USING ERRCODE = '22023';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('frankfurter', 'open_er_api', 'latest', 'historical', 'resolved') THEN
    RAISE EXCEPTION 'Unknown exchange rate source' USING ERRCODE = '22023';
  END IF;

  SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = p_expense_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('updated', false, 'reason', 'not_found');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || v_trip::text, 0));

  UPDATE public.expenses e
     SET fx_rate = p_rate, fx_rate_date = p_rate_date, rate_source = p_source, base_currency_amount = e.amount * p_rate
    FROM public.trips t
   WHERE e.id = p_expense_id AND t.id = e.trip_id
     AND t.settlement_snapshot IS NULL
     AND e.currency IS DISTINCT FROM coalesce(t.base_currency, 'GBP')
     AND e.rate_source IS DISTINCT FROM 'manual'
     AND (e.fx_rate IS NULL OR e.rate_source IN ('latest', 'frankfurter', 'historical'))
  RETURNING e.id INTO v_id;

  IF v_id IS NULL THEN
    SELECT e.currency, coalesce(t.base_currency, 'GBP'), e.rate_source, t.settlement_snapshot IS NOT NULL
      INTO v_cur, v_base, v_src, v_frozen
      FROM public.expenses e JOIN public.trips t ON t.id = e.trip_id WHERE e.id = p_expense_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('updated', false, 'reason', 'not_found');
    END IF;
    RETURN jsonb_build_object('updated', false, 'reason', CASE WHEN v_frozen THEN 'frozen' WHEN v_cur = v_base THEN 'base_currency' WHEN v_src = 'manual' THEN 'manual' ELSE 'final' END);
  END IF;

  UPDATE public.expense_splits s SET base_currency_amount = s.amount * p_rate WHERE s.expense_id = p_expense_id;
  RETURN jsonb_build_object('updated', true, 'reason', NULL);
END
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants (explicit; CREATE OR REPLACE keeps old ACLs, so they are restated)
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.trip_ledger_minor(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_ledger_minor(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.trip_participant_balance_minor(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_participant_balance_minor(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION public.freeze_settlements(uuid, jsonb, jsonb, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freeze_settlements(uuid, jsonb, jsonb, uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_settlement_currency() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_frozen_trip_money() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.apply_fx_rate(uuid, numeric, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_fx_rate(uuid, numeric, date, text) TO service_role;
