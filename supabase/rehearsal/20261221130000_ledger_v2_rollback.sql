-- ROLLBACK of 20261221130000_ledger_v2.sql. Puts back the bodies that were live on 2026-12-21 (verbatim from the live dump) and removes what the migration added.
-- Paste as ONE batch. Nothing here touches data. After it, the deployed client keeps working exactly as before the migration.
-- (The front end of the same release must be rolled back too: it no longer matches the old rounding.)
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DROP TRIGGER IF EXISTS trigger_guard_settlement_currency ON public.settlements;
DROP TRIGGER IF EXISTS trigger_guard_frozen_carryover ON public.settlement_carryovers;
DROP TRIGGER IF EXISTS trigger_guard_frozen_base_currency ON public.trips;

-- freeze_settlements: the receipt-claims version (live body)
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
    IF v_amount IS NULL OR v_amount = 'NaN'::numeric OR v_amount IN ('Infinity'::numeric, '-Infinity'::numeric)
       OR v_amount <= 0 OR v_amount >= 1e9 OR round(v_amount, 2) <= 0 THEN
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
    v_amount := round((v_item ->> 'amount')::numeric, 2);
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

-- trip_participant_balance_minor: the live body (it did not read trip_ledger_minor)
CREATE OR REPLACE FUNCTION public.trip_participant_balance_minor(p_trip_id uuid, p_user_id uuid)
 RETURNS TABLE(net_minor numeric, unconvertible_expenses integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_base text;
  v_exp int;
  v_paid numeric := 0;
  v_owed numeric := 0;
  v_sp numeric := 0;
  v_sr numeric := 0;
  v_unconv int := 0;
BEGIN
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF v_base IS NULL THEN
    RETURN QUERY SELECT 0::numeric, 0;
    RETURN;
  END IF;
  v_exp := public.currency_exponent(v_base);

  WITH ex AS (
    SELECT e.id, e.paid_by, e.amount,
           CASE WHEN e.currency = v_base THEN 1::numeric ELSE e.fx_rate END AS rate,
           (coalesce(e.ai_parsed, false) AND e.status IS NOT NULL
             AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id)) AS itemised
    FROM public.expenses e
    WHERE e.trip_id = p_trip_id
  )
  SELECT
    coalesce(sum(CASE WHEN ex.rate IS NOT NULL AND ex.paid_by = p_user_id
                      THEN round(ex.amount * ex.rate * power(10::numeric, v_exp)) END), 0),
    coalesce(sum(CASE WHEN ex.rate IS NOT NULL THEN
        CASE WHEN ex.itemised THEN
          (SELECT coalesce(sum(round(c.amount_owed * ex.rate * power(10::numeric, v_exp))), 0)
             FROM public.expense_item_claims c WHERE c.expense_id = ex.id AND c.user_id = p_user_id)
        ELSE
          (SELECT coalesce(sum(round(s.amount * ex.rate * power(10::numeric, v_exp))), 0)
             FROM public.expense_splits s WHERE s.expense_id = ex.id AND s.user_id = p_user_id)
        END END), 0),
    count(*) FILTER (WHERE ex.rate IS NULL AND (
        ex.paid_by = p_user_id
        OR EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = ex.id AND s.user_id = p_user_id)
        OR EXISTS (SELECT 1 FROM public.expense_item_claims c WHERE c.expense_id = ex.id AND c.user_id = p_user_id)))
  INTO v_paid, v_owed, v_unconv
  FROM ex;

  SELECT
    coalesce(sum(CASE WHEN st.from_user_id = p_user_id
      THEN round(st.amount * power(10::numeric, public.currency_exponent(coalesce(st.currency, v_base)))) END), 0),
    coalesce(sum(CASE WHEN st.to_user_id = p_user_id
      THEN round(st.amount * power(10::numeric, public.currency_exponent(coalesce(st.currency, v_base)))) END), 0)
  INTO v_sp, v_sr
  FROM public.settlements st
  WHERE st.trip_id = p_trip_id
    AND coalesce(st.status, 'confirmed') NOT IN ('suggested', 'marked_paid');

  -- Carryovers behave like a settlement with from/to reversed (debtor loses).
  SELECT v_sp + coalesce(sum(CASE WHEN c.to_user_id = p_user_id
                                  THEN round(c.amount * power(10::numeric, v_exp)) END), 0),
         v_sr + coalesce(sum(CASE WHEN c.from_user_id = p_user_id
                                  THEN round(c.amount * power(10::numeric, v_exp)) END), 0)
  INTO v_sp, v_sr
  FROM public.settlement_carryovers c
  WHERE c.trip_id = p_trip_id AND c.currency = v_base;

  RETURN QUERY SELECT (v_paid - v_owed + v_sp - v_sr), v_unconv;
END;
$function$
;

REVOKE ALL ON FUNCTION public.freeze_settlements(uuid, jsonb, jsonb, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freeze_settlements(uuid, jsonb, jsonb, uuid[]) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.trip_participant_balance_minor(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_participant_balance_minor(uuid, uuid) TO service_role;

DROP FUNCTION IF EXISTS public.guard_settlement_currency();
DROP FUNCTION IF EXISTS public.guard_frozen_trip_money();
DROP FUNCTION IF EXISTS public.apply_fx_rate(uuid, numeric, date, text);
DROP FUNCTION IF EXISTS public.trip_ledger_minor(uuid);

COMMIT;
