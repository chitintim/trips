SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The money rules of the round 3 reviews (fourth batch).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   1. THREE-DECIMAL CURRENCIES (money review M2). Payments are stored with two decimals (settlements.amount is numeric(10,2)), so a trip whose currency has three (BHD, IQD,
--      JOD, KWD, LYD, OMR, TND; public.currency_exponent says which) would store amounts other than the ones shown. No trip can be given such a currency, by anybody or any road
--      (hint three_decimal_base); and on a trip that has one all the same, no payment, carried balance or freeze is written (the same hint). record_payment and
--      add_settlement_carryover say it first (20261223150000). Production has no such trip: the pre-flight counts them and must say 0.
--   2. A CARRIED DEBT IS OWED ONCE (money review S1). trip_ledger_minor (record_payment, freeze_settlements, leaving, removal, account deletion all ask it) now also takes a
--      balance carried OUT of a trip off that trip. People on the source trip can read those lines. Taking the line back in the other trip puts the debt back.
--   3. WHO MAY CARRY WHAT (review 143 items 8 and 18). Because a line now changes the trip it came from, NOBODY signed in, organiser of either trip or site admin included,
--      can write one unless both people are on this trip and on the source trip (hint not_allowed; somebody who has left the source trip still counts there) and the
--      source trip's position between them supports the amount (hint carry_more_than_owed): at most greatest(0, least(owed, position(to))), where owed is the smaller of
--      what the payer owes and what they would owe with the waiting payments made TO them left out (_carry_owed_minor). So money somebody says they sent the payer,
--      not yet confirmed, is never turned into a debt on another trip, and nothing at all is carried when either is square. The position is the app's one rule (_trip_position_minor: the ledger, plus payments still waiting with a look-alike pair counted once,
--      less a frozen trip's few units of old rounding). A line must be in the currency both trips count in. This holds for the function and for a direct insert; a call
--      with no signed-in person is not checked, as before.
--      Somebody who may not write the line at all (does not organise this trip, cannot see the source trip, or names another writer) gets the row rule's own refusal
--      before anything about the trips or the money is read (a_carry_caller, the first trigger to run): no error tells them a figure.
--      On a FROZEN source trip the listed payments that are still only proposals ("suggested") stop asking for what was carried: each is lowered to what its payer still
--      owes and its receiver is still owed there, or removed. The to-do, the attention list and the payment reminder all read those rows. The trip stays frozen. Where that
--      would leave somebody there owed, and somebody else owing, with nothing listed between them, a payment between the two is listed instead. Changing the list
--      takes somebody who organises the source trip (hint not_allowed). If it still would not cover everybody it did, the line is refused (hint carry_breaks_list).
--   4. The error log stores no invite or receipt claim code: "/join/<code>" and "/claim/<code>" in a report's address, message or stack lose the code (security
--      review 127, note 7; 160, note 3).
--
-- DEPENDS ON: 20261221130000 (the ledger) and 20261223150000 (add_settlement_carryover). NOT on the money lockdown: before or after it.
-- REPLACES, from its only definition: trip_ledger_minor(uuid) (20261221130000, md5 of prosrc 472a844a4933ded13c9348733ca0d4dd).
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261224140000_carried_debts_and_three_decimals_rollback.sql.

DO $$
BEGIN
  IF to_regprocedure('public.trip_ledger_minor(uuid)') IS NULL OR to_regprocedure('public.currency_exponent(text)') IS NULL THEN
    RAISE EXCEPTION 'money rules: apply 20261221130000 (the ledger) first';
  END IF;
  IF to_regprocedure('public.add_settlement_carryover(uuid,uuid,uuid,uuid,numeric,text)') IS NULL THEN
    RAISE EXCEPTION 'money rules: apply 20261223150000 (the money functions) first';
  END IF;
  IF to_regprocedure('public._account_is_deleted(uuid)') IS NULL THEN
    RAISE EXCEPTION 'money rules: apply 20261223120000 (data rights) first';
  END IF;
  IF to_regclass('public.client_errors') IS NULL THEN
    RAISE EXCEPTION 'money rules: client_errors is missing; this is not the expected database';
  END IF;
  -- first run only: the ledger being replaced must be the one this file was written from
  IF to_regprocedure('public.guard_three_decimal_base()') IS NULL
     AND (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.trip_ledger_minor(uuid)'::regprocedure) <> '472a844a4933ded13c9348733ca0d4dd' THEN
    RAISE EXCEPTION 'money rules: trip_ledger_minor is not the version this file replaces; look at it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. No three-decimal trip currency, and no money written on a trip that has one
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_three_decimal_base()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base text;
BEGIN
  -- nested, not one condition: only a trips row has these columns
  IF TG_TABLE_NAME = 'trips' THEN
    IF TG_OP = 'INSERT' THEN
      IF public.currency_exponent(NEW.base_currency) > 2 THEN
        RAISE EXCEPTION 'A trip can''t be in % yet: that currency has three decimals and payments are kept with two. Choose another currency.', NEW.base_currency USING ERRCODE = '22023', HINT = 'three_decimal_base';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.base_currency IS DISTINCT FROM OLD.base_currency THEN
      IF public.currency_exponent(NEW.base_currency) > 2 THEN
        RAISE EXCEPTION 'A trip can''t be in % yet: that currency has three decimals and payments are kept with two. Choose another currency.', NEW.base_currency USING ERRCODE = '22023', HINT = 'three_decimal_base';
      END IF;
      RETURN NEW;
    END IF;
    -- a freeze (the snapshot is written), not an unfreeze
    IF NEW.settlement_snapshot IS NULL OR NEW.settlement_snapshot IS NOT DISTINCT FROM OLD.settlement_snapshot THEN
      RETURN NEW;
    END IF;
    v_base := NEW.base_currency;
  ELSE
    SELECT t.base_currency INTO v_base FROM public.trips t WHERE t.id = NEW.trip_id;
  END IF;
  IF public.currency_exponent(v_base) > 2 THEN
    RAISE EXCEPTION 'Payments can''t be written down on a trip in %: it has three decimals and payments are kept with two. Change the trip''s currency first.', v_base USING ERRCODE = '22023', HINT = 'three_decimal_base';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_three_decimal_base() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.trips;
CREATE TRIGGER zz_three_decimal_base BEFORE INSERT OR UPDATE OF base_currency, settlement_snapshot ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.guard_three_decimal_base();
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.settlements;
CREATE TRIGGER zz_three_decimal_base BEFORE INSERT ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.guard_three_decimal_base();
DROP TRIGGER IF EXISTS zz_three_decimal_base ON public.settlement_carryovers;
CREATE TRIGGER zz_three_decimal_base BEFORE INSERT ON public.settlement_carryovers FOR EACH ROW EXECUTE FUNCTION public.guard_three_decimal_base();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The ledger: a balance carried out of a trip is off that trip (the body of 20261221130000 with the block marked ">>> carried out")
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
    -- >>> carried OUT of this trip into another (round 3 money review, S1): that debt is owed there now, so here it counts as dealt with, the exact reverse of the two lines
    --     above. Only where the other trip counts it (the same currency as its own) and both people are on this trip, so it never brings a stranger in.
    UNION ALL
    SELECT c.from_user_id, round(c.amount * power(10::numeric, v_bexp)) FROM public.settlement_carryovers c JOIN public.trips d ON d.id = c.trip_id
     WHERE c.source_trip_id = p_trip_id AND c.trip_id <> p_trip_id AND c.currency = v_base AND coalesce(d.base_currency, 'GBP') = v_base
       AND EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = c.from_user_id)
       AND EXISTS (SELECT 1 FROM public.trip_participants b WHERE b.trip_id = p_trip_id AND b.user_id = c.to_user_id)
    UNION ALL
    SELECT c.to_user_id, -round(c.amount * power(10::numeric, v_bexp)) FROM public.settlement_carryovers c JOIN public.trips d ON d.id = c.trip_id
     WHERE c.source_trip_id = p_trip_id AND c.trip_id <> p_trip_id AND c.currency = v_base AND coalesce(d.base_currency, 'GBP') = v_base
       AND EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = c.from_user_id)
       AND EXISTS (SELECT 1 FROM public.trip_participants b WHERE b.trip_id = p_trip_id AND b.user_id = c.to_user_id)
    -- <<< carried out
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

DROP POLICY IF EXISTS "Participants of the source trip can view carried balances" ON public.settlement_carryovers;
CREATE POLICY "Participants of the source trip can view carried balances" ON public.settlement_carryovers
  FOR SELECT TO authenticated USING (public.can_view_trip(source_trip_id, auth.uid()));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who may carry what
-- ---------------------------------------------------------------------------------------------------------------------
-- First of all, and before anything is read: a caller who may not write this line is told what the row rule would tell them, whatever the figures, the people or
-- the trips. Row triggers run before the row rule and in name order, and the later ones (deleted account, frozen trip, the ceiling below) answer out of data this
-- caller may not read; this one is named to run first. It asks only what the insert rule asks (20260707110000), and it raises rather than leaving the refusal to
-- the rule, so it also holds for a database function a signed-in person calls. Like guard_frozen_trip_money it goes by the role the request runs as, so the
-- service role and the database's owner are not checked (the row rule does not bind them either). An anonymous request is refused before any trigger runs.
CREATE OR REPLACE FUNCTION public.guard_carry_caller()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF coalesce(current_setting('role', true), '') NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF v_uid IS NOT NULL AND NEW.created_by IS NOT DISTINCT FROM v_uid
     AND coalesce(public.is_trip_organizer(NEW.trip_id, v_uid), false) AND coalesce(public.can_view_trip(NEW.source_trip_id, v_uid), false) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'new row violates row-level security policy for table "settlement_carryovers"' USING ERRCODE = '42501';
END
$$;
REVOKE ALL ON FUNCTION public.guard_carry_caller() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_carry_caller ON public.settlement_carryovers;
CREATE TRIGGER a_carry_caller BEFORE INSERT ON public.settlement_carryovers FOR EACH ROW EXECUTE FUNCTION public.guard_carry_caller();

DROP FUNCTION IF EXISTS public._pair_owed_minor(uuid, uuid, uuid);   -- an earlier draft of this file checked a figure between two people

-- Where each person stands on a trip, the app's one position rule (src/lib/money/position.ts), in minor units of the trip currency (below zero = owes): the ledger,
-- every payment still waiting counted as sent (two that look like the same one, each within 24 hours of the one before, count once, and not at all when one of
-- them has arrived), and on a frozen trip a few units of old rounding as square. p_without_to leaves out the waiting payments made TO that one person, everything
-- else counted the same (heldPayers asks it: would they owe without money they have not confirmed?). NULL leaves nothing out.
CREATE OR REPLACE FUNCTION public._trip_position_minor(p_trip_id uuid, p_without_to uuid)
RETURNS TABLE (user_id uuid, minor numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH t AS (
    SELECT coalesce(base_currency, 'GBP') AS base, settlement_snapshot IS NOT NULL AS frozen,
           power(10::numeric, public.currency_exponent(coalesce(base_currency, 'GBP'))) AS unit
      FROM public.trips WHERE id = p_trip_id
  ),
  sent AS (
    SELECT s.id, s.from_user_id, s.to_user_id, coalesce(s.status, 'confirmed') AS status, s.created_at, coalesce(s.currency, t.base) AS currency,
           round(s.amount * power(10::numeric, public.currency_exponent(coalesce(s.currency, t.base)))) AS units
      FROM public.settlements s, t
     WHERE s.trip_id = p_trip_id AND coalesce(s.status, 'confirmed') <> 'suggested'
  ),
  marked AS (
    SELECT sent.*, CASE WHEN row_number() OVER w = 1 OR sent.created_at - lag(sent.created_at) OVER w >= interval '24 hours' THEN 1 ELSE 0 END AS opens
      FROM sent
    WINDOW w AS (PARTITION BY sent.from_user_id, sent.to_user_id, sent.units, sent.currency ORDER BY sent.created_at NULLS FIRST, sent.id::text COLLATE "C")
  ),
  grouped AS (
    SELECT marked.*, sum(marked.opens) OVER (PARTITION BY marked.from_user_id, marked.to_user_id, marked.units, marked.currency
                                              ORDER BY marked.created_at NULLS FIRST, marked.id::text COLLATE "C") AS grp
      FROM marked
  ),
  numbered AS (
    SELECT grouped.*,
           row_number() OVER (PARTITION BY from_user_id, to_user_id, units, currency, grp ORDER BY created_at NULLS FIRST, id::text COLLATE "C") AS nth,
           bool_or(status = 'confirmed') OVER (PARTITION BY from_user_id, to_user_id, units, currency, grp) AS one_arrived
      FROM grouped
  ),
  waiting AS (
    SELECT n.from_user_id, n.to_user_id, n.units FROM numbered n, t
     WHERE n.status = 'marked_paid' AND n.currency = t.base AND n.nth = 1 AND NOT n.one_arrived AND n.to_user_id IS DISTINCT FROM p_without_to
  ),
  stands AS (
    SELECT m.uid, sum(m.d) AS n FROM (
      SELECT l.user_id AS uid, l.net_minor::numeric AS d FROM public.trip_ledger_minor(p_trip_id) l
      UNION ALL SELECT w.from_user_id, w.units FROM waiting w
      UNION ALL SELECT w.to_user_id, -w.units FROM waiting w
    ) m GROUP BY m.uid
  )
  -- the app's frozenDriftToleranceMinor: one unit for each foreign-currency expense with a rate that they paid or are in, and only with no listed payment left
  SELECT s.uid, CASE
           WHEN t.frozen AND abs(s.n) <= (
                  SELECT count(*) FROM public.expenses e
                   WHERE e.trip_id = p_trip_id AND e.currency <> t.base AND e.fx_rate IS NOT NULL
                     AND (e.paid_by = s.uid
                          OR EXISTS (SELECT 1 FROM public.expense_splits sp WHERE sp.expense_id = e.id AND sp.user_id = s.uid)
                          OR EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = e.id AND c.user_id = s.uid)))
                AND NOT EXISTS (SELECT 1 FROM public.settlements x WHERE x.trip_id = p_trip_id AND x.status = 'suggested' AND (x.from_user_id = s.uid OR x.to_user_id = s.uid))
           THEN 0 ELSE s.n END
    FROM stands s, t
$$;
REVOKE ALL ON FUNCTION public._trip_position_minor(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._trip_position_minor(p_trip_id uuid)
RETURNS TABLE (user_id uuid, minor numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.user_id, p.minor FROM public._trip_position_minor(p_trip_id, NULL::uuid) p
$$;
REVOKE ALL ON FUNCTION public._trip_position_minor(uuid) FROM PUBLIC, anon, authenticated;

-- The most of one person's debt on a trip that may be carried to another (carryableDebts, src/lib/money/position.ts; shared cases in heldCases.json): the smaller
-- of what they owe by the position and what they would owe with the waiting payments made TO them left out, in minor units, never below zero. Zero for somebody
-- who owes only through that money (heldPayers).
CREATE OR REPLACE FUNCTION public._carry_owed_minor(p_trip_id uuid, p_user_id uuid)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT greatest(0, least(
    -coalesce((SELECT sum(p.minor) FROM public._trip_position_minor(p_trip_id) p WHERE p.user_id = p_user_id), 0),
    -coalesce((SELECT sum(p.minor) FROM public._trip_position_minor(p_trip_id, p_user_id) p WHERE p.user_id = p_user_id), 0)))
$$;
REVOKE ALL ON FUNCTION public._carry_owed_minor(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_carried_debt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_source_base text;
  v_base text;
  v_to numeric;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- the line is there already: the unique index decides (the same call repeated answers with it)
  IF EXISTS (SELECT 1 FROM public.settlement_carryovers c WHERE c.source_trip_id = NEW.source_trip_id AND c.from_user_id = NEW.from_user_id AND c.to_user_id = NEW.to_user_id) THEN
    RETURN NEW;
  END IF;
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = NEW.trip_id;
  -- a three-decimal trip takes no money at all: zz_three_decimal_base, which runs next, says so
  IF public.currency_exponent(v_base) > 2 THEN
    RETURN NEW;
  END IF;
  -- one carry at a time from a trip: two organisers must not both carry the same debt away
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || NEW.source_trip_id::text, 0));
  -- the same call twice at once: the other one has written it while this one waited
  IF EXISTS (SELECT 1 FROM public.settlement_carryovers c WHERE c.source_trip_id = NEW.source_trip_id AND c.from_user_id = NEW.from_user_id AND c.to_user_id = NEW.to_user_id) THEN
    RETURN NEW;
  END IF;
  IF (SELECT count(*) FROM public.trip_participants p WHERE p.trip_id = NEW.trip_id AND p.active AND p.user_id IN (NEW.from_user_id, NEW.to_user_id)) < 2
     OR (SELECT count(*) FROM public.trip_participants p WHERE p.trip_id = NEW.source_trip_id AND p.user_id IN (NEW.from_user_id, NEW.to_user_id)) < 2 THEN
    RAISE EXCEPTION 'Both people have to be on this trip to bring their balance over.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  SELECT coalesce(t.base_currency, 'GBP') INTO v_source_base FROM public.trips t WHERE t.id = NEW.source_trip_id;
  SELECT coalesce(sum(p.minor), 0) INTO v_to FROM public._trip_position_minor(NEW.source_trip_id) p WHERE p.user_id = NEW.to_user_id;
  IF NEW.currency IS DISTINCT FROM v_source_base OR NEW.currency IS DISTINCT FROM v_base
     OR round(NEW.amount * power(10::numeric, public.currency_exponent(v_source_base))) > greatest(0, least(public._carry_owed_minor(NEW.source_trip_id, NEW.from_user_id), v_to)) THEN
    RAISE EXCEPTION 'That is more than is owed between them on the other trip.' USING ERRCODE = 'P0001', HINT = 'carry_more_than_owed';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_carried_debt() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_guard_carried_debt ON public.settlement_carryovers;
CREATE TRIGGER zz_guard_carried_debt BEFORE INSERT ON public.settlement_carryovers FOR EACH ROW EXECUTE FUNCTION public.guard_carried_debt();

-- After a balance has left a frozen trip, its listed payments must not go on asking for it. A listed payment is lowered only as far as the source trip's position
-- (_trip_position_minor, the guard's rule) stops supporting it, and only one with either of the line's two people on it. Taking one away can leave somebody owed
-- and somebody else owing with nothing listed between them (the list paid them through the line's two people): that is listed between those two instead, so no
-- debt drops off the list. Changing the list takes the source trip's organiser, and the whole line is refused when it would still not cover somebody it covered.
CREATE OR REPLACE FUNCTION public.trim_carried_proposals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_base text;
  v_unit numeric;
  v_room jsonb;       -- where each person stands now, less what the payments read so far ask (minor units; below zero = owes)
  v_open_was jsonb;   -- position plus what they are listed to pay, less what they are listed to get, before this line: 0 = the list covers them
  v_open_now jsonb;   -- the same after this line and the trim
  v_cuts jsonb := '[]'::jsonb;
  v_amount numeric;
  v_pay numeric;
  v_adds jsonb := '[]'::jsonb;
  v_gap jsonb;        -- what the trim would leave newly unlisted (below zero = owes with nobody to pay)
  f text;
  t text;
  r record;
BEGIN
  SELECT coalesce(x.base_currency, 'GBP') INTO v_base FROM public.trips x WHERE x.id = NEW.source_trip_id AND x.settlement_snapshot IS NOT NULL;
  IF NOT FOUND OR NEW.currency <> v_base THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('settlement_freeze:' || NEW.source_trip_id::text, 0));
  v_unit := power(10::numeric, public.currency_exponent(v_base));
  v_amount := round(NEW.amount * v_unit);
  SELECT coalesce(jsonb_object_agg(x.user_id, x.minor), '{}'::jsonb) INTO v_room FROM public._trip_position_minor(NEW.source_trip_id) x;
  v_open_now := v_room;
  f := NEW.from_user_id::text;
  t := NEW.to_user_id::text;
  v_open_was := v_room || jsonb_build_object(f, coalesce((v_room ->> f)::numeric, 0) - v_amount, t, coalesce((v_room ->> t)::numeric, 0) + v_amount);
  -- payments between two other people first (they stay as they are), the line's own pair last
  FOR r IN SELECT s.id, s.from_user_id::text AS pf, s.to_user_id::text AS pt, round(s.amount * v_unit) AS minor,
                  (s.from_user_id IN (NEW.from_user_id, NEW.to_user_id) OR s.to_user_id IN (NEW.from_user_id, NEW.to_user_id)) AS touched
             FROM public.settlements s
            WHERE s.trip_id = NEW.source_trip_id AND s.status = 'suggested' AND coalesce(s.currency, v_base) = v_base
            ORDER BY 5, (s.from_user_id = NEW.from_user_id AND s.to_user_id = NEW.to_user_id), s.amount, s.id
  LOOP
    v_pay := r.minor;
    IF r.touched THEN
      v_pay := greatest(0, least(r.minor, -coalesce((v_room ->> r.pf)::numeric, 0), coalesce((v_room ->> r.pt)::numeric, 0)));
      IF v_pay < r.minor THEN
        IF v_pay <= 1 THEN
          v_pay := 0;
        END IF;
        v_cuts := v_cuts || jsonb_build_object('id', r.id, 'minor', v_pay);
      END IF;
    END IF;
    v_room := v_room || jsonb_build_object(r.pf, coalesce((v_room ->> r.pf)::numeric, 0) + v_pay, r.pt, coalesce((v_room ->> r.pt)::numeric, 0) - v_pay);
    v_open_was := v_open_was || jsonb_build_object(r.pf, coalesce((v_open_was ->> r.pf)::numeric, 0) + r.minor, r.pt, coalesce((v_open_was ->> r.pt)::numeric, 0) - r.minor);
    v_open_now := v_open_now || jsonb_build_object(r.pf, coalesce((v_open_now ->> r.pf)::numeric, 0) + v_pay, r.pt, coalesce((v_open_now ->> r.pt)::numeric, 0) - v_pay);
  END LOOP;
  IF v_cuts = '[]'::jsonb THEN
    RETURN NULL;
  END IF;
  IF v_uid IS NOT NULL AND NOT coalesce(public.is_trip_organizer(NEW.source_trip_id, v_uid), false) THEN
    RAISE EXCEPTION 'That changes who is listed to pay on the other trip, so somebody who organises both trips has to bring it over.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  -- list what the cuts would leave unlisted: the biggest debt to the biggest credit, until one side runs out
  SELECT coalesce(jsonb_object_agg(n.key, n.value::numeric - coalesce((v_open_was ->> n.key)::numeric, 0)), '{}'::jsonb) INTO v_gap
    FROM jsonb_each_text(v_open_now) n WHERE abs(n.value::numeric) > abs(coalesce((v_open_was ->> n.key)::numeric, 0)) + 1;
  LOOP
    SELECT g.key INTO f FROM jsonb_each_text(v_gap) g WHERE g.value::numeric < -1 ORDER BY g.value::numeric, g.key LIMIT 1;
    SELECT g.key INTO t FROM jsonb_each_text(v_gap) g WHERE g.value::numeric > 1 ORDER BY g.value::numeric DESC, g.key LIMIT 1;
    EXIT WHEN f IS NULL OR t IS NULL;
    v_pay := least(-(v_gap ->> f)::numeric, (v_gap ->> t)::numeric);
    v_adds := v_adds || jsonb_build_object('from', f, 'to', t, 'minor', v_pay);
    v_gap := v_gap || jsonb_build_object(f, (v_gap ->> f)::numeric + v_pay, t, (v_gap ->> t)::numeric - v_pay);
    v_open_now := v_open_now || jsonb_build_object(f, coalesce((v_open_now ->> f)::numeric, 0) + v_pay, t, coalesce((v_open_now ->> t)::numeric, 0) - v_pay);
  END LOOP;
  -- Reached only when the list was already stale before this line: it asks for somebody who is no longer owed, or leaves somebody out. With a list that covers
  -- everybody, what the cuts open on one side they open on the other, and it is paired above. A list goes stale when a payment made before the freeze is taken
  -- away afterwards (the direct delete, until 20261223160000). The app predicts this refusal (listAfterCarry); tested in carriedChains.test.ts.
  -- one minor unit of room: a listed penny that goes with the rounding
  IF EXISTS (SELECT 1 FROM jsonb_each_text(v_open_now) n WHERE abs(n.value::numeric) > abs(coalesce((v_open_was ->> n.key)::numeric, 0)) + 1) THEN
    RAISE EXCEPTION 'That would leave somebody on the other trip with nobody listed to pay them. Unfreeze that trip first, bring the balance over, then freeze it again.' USING ERRCODE = 'P0001', HINT = 'carry_breaks_list';
  END IF;
  FOR r IN SELECT (c ->> 'id')::uuid AS id, (c ->> 'minor')::numeric AS minor FROM jsonb_array_elements(v_cuts) c
  LOOP
    IF r.minor = 0 THEN
      DELETE FROM public.settlements s WHERE s.id = r.id;
    ELSE
      UPDATE public.settlements s SET amount = r.minor / v_unit WHERE s.id = r.id;
    END IF;
  END LOOP;
  FOR r IN SELECT (c ->> 'from')::uuid AS pf, (c ->> 'to')::uuid AS pt, (c ->> 'minor')::numeric AS minor FROM jsonb_array_elements(v_adds) c
  LOOP
    UPDATE public.settlements s SET amount = s.amount + r.minor / v_unit
     WHERE s.id = (SELECT x.id FROM public.settlements x WHERE x.trip_id = NEW.source_trip_id AND x.status = 'suggested' AND coalesce(x.currency, v_base) = v_base
                      AND x.from_user_id = r.pf AND x.to_user_id = r.pt ORDER BY x.id LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.settlements (trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at)
      VALUES (NEW.source_trip_id, r.pf, r.pt, r.minor / v_unit, v_base, 'suggested', coalesce(v_uid, NEW.created_by), now());
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.trim_carried_proposals() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_trim_carried_proposals ON public.settlement_carryovers;
CREATE TRIGGER zz_trim_carried_proposals AFTER INSERT ON public.settlement_carryovers FOR EACH ROW EXECUTE FUNCTION public.trim_carried_proposals();

-- The same kind of leak in an earlier guard (20261223120000): guard_deleted_money runs before the row rules and compares what is written with the share or the
-- balance a deleted account already has, so anybody signed in could find that figure by trying amounts. This runs first and gives somebody who cannot see the
-- trip the refusal they get anyway, whatever the figure. Role, not sign-in, as in guard_carry_caller.
CREATE OR REPLACE FUNCTION public.guard_deleted_money_caller()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_new jsonb := to_jsonb(NEW);
  v_trip uuid;
BEGIN
  IF coalesce(current_setting('role', true), '') NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF NOT (public._account_is_deleted((v_new ->> 'user_id')::uuid) OR public._account_is_deleted((v_new ->> 'from_user_id')::uuid)
          OR public._account_is_deleted((v_new ->> 'to_user_id')::uuid)) THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'expense_splits' THEN
    SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = (v_new ->> 'expense_id')::uuid;
  ELSE
    v_trip := (v_new ->> 'trip_id')::uuid;
  END IF;
  IF coalesce(public.can_view_trip(v_trip, auth.uid()), false) THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'settlements' THEN
    RAISE EXCEPTION 'Only organizers can record a payment directly' USING ERRCODE = '42501';
  END IF;
  RAISE EXCEPTION 'new row violates row-level security policy for table "expense_splits"' USING ERRCODE = '42501';
END
$$;
REVOKE ALL ON FUNCTION public.guard_deleted_money_caller() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS a_deleted_money_caller ON public.expense_splits;
CREATE TRIGGER a_deleted_money_caller BEFORE INSERT OR UPDATE OF amount, user_id ON public.expense_splits FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money_caller();
DROP TRIGGER IF EXISTS a_deleted_money_caller ON public.settlements;
CREATE TRIGGER a_deleted_money_caller BEFORE INSERT ON public.settlements FOR EACH ROW EXECUTE FUNCTION public.guard_deleted_money_caller();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. No invite code and no claim code in the error log
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.scrub_client_error()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.url := regexp_replace(NEW.url, '(/(join|claim)/)[^/?#[:space:]:)]+', '\1<code>', 'g');
  NEW.message := regexp_replace(NEW.message, '(/(join|claim)/)[^/?#[:space:]:)]+', '\1<code>', 'g');
  NEW.stack := regexp_replace(NEW.stack, '(/(join|claim)/)[^/?#[:space:]:)]+', '\1<code>', 'g');
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.scrub_client_error() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS scrub_client_error ON public.client_errors;
CREATE TRIGGER scrub_client_error BEFORE INSERT ON public.client_errors FOR EACH ROW EXECUTE FUNCTION public.scrub_client_error();
