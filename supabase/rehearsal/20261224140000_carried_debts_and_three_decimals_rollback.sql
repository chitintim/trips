-- Undoes 20261224140000_carried_debts_and_three_decimals.sql. No data is lost. A balance carried into another trip is asked for on BOTH trips again, three-decimal currencies can be
-- chosen again, and a carried line is no longer checked against what is owed. Listed payments already lowered or removed on a frozen source trip stay so (unfreeze and
-- freeze again there). Put the front end that expects the old sum back first.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS scrub_client_error ON public.client_errors;
DROP FUNCTION IF EXISTS public.scrub_client_error();
DROP TRIGGER IF EXISTS zz_trim_carried_proposals ON public.settlement_carryovers;
DROP FUNCTION IF EXISTS public.trim_carried_proposals();
DROP TRIGGER IF EXISTS zz_guard_carried_debt ON public.settlement_carryovers;
DROP FUNCTION IF EXISTS public.guard_carried_debt();
DROP FUNCTION IF EXISTS public._carry_owed_minor(uuid, uuid);
DROP FUNCTION IF EXISTS public._trip_position_minor(uuid);
DROP FUNCTION IF EXISTS public._trip_position_minor(uuid, uuid);
DROP TRIGGER IF EXISTS a_carry_caller ON public.settlement_carryovers;
DROP FUNCTION IF EXISTS public.guard_carry_caller();
DROP TRIGGER IF EXISTS a_deleted_money_caller ON public.expense_splits;
DROP TRIGGER IF EXISTS a_deleted_money_caller ON public.settlements;
DROP FUNCTION IF EXISTS public.guard_deleted_money_caller();
DROP FUNCTION IF EXISTS public._pair_owed_minor(uuid, uuid, uuid);
DROP POLICY IF EXISTS "Participants of the source trip can view carried balances" ON public.settlement_carryovers;
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.trips;
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.settlements;
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.settlement_carryovers;
DROP FUNCTION IF EXISTS public.guard_three_decimal_base();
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
NOTIFY pgrst, 'reload schema';
COMMIT;
