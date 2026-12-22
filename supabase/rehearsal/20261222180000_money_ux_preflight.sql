-- PRE-FLIGHT for 20261222180000_money_ux.sql. READ-ONLY (SELECTs only). Run before applying; every query has a "Safe if" line.

-- 1. The names the migration creates are free (or already its own). Safe if: 0 rows.
SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
  AND ((p.proname = 'record_payment' AND pg_get_function_identity_arguments(p.oid) <> 'p_trip_id uuid, p_to_user uuid, p_amount numeric, p_note text, p_client_id uuid, p_from_user uuid, p_method text, p_paid_on date, p_confirm_over boolean')
    OR (p.proname = 'delete_recorded_payment' AND pg_get_function_identity_arguments(p.oid) <> 'p_settlement_id uuid')
    OR (p.proname = 'restore_expense' AND pg_get_function_identity_arguments(p.oid) <> 'p_expense_id uuid'));

-- 2. The wave-1 objects it needs exist. Safe if: every row says true.
SELECT 'expense_history' AS object, to_regclass('public.expense_history') IS NOT NULL AS present
UNION ALL SELECT 'trip_ledger_minor(uuid)', to_regprocedure('public.trip_ledger_minor(uuid)') IS NOT NULL
UNION ALL SELECT '_trip_frozen_raw(uuid)', to_regprocedure('public._trip_frozen_raw(uuid)') IS NOT NULL
UNION ALL SELECT 'is_trip_organizer(uuid,uuid)', to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NOT NULL
UNION ALL SELECT 'is_trip_participant(uuid,uuid)', to_regprocedure('public.is_trip_participant(uuid,uuid)') IS NOT NULL
UNION ALL SELECT '_settlement_can_manage(uuid,uuid)', to_regprocedure('public._settlement_can_manage(uuid,uuid)') IS NOT NULL
UNION ALL SELECT 'currency_exponent(text)', to_regprocedure('public.currency_exponent(text)') IS NOT NULL
UNION ALL SELECT '_expense_creator(uuid)', to_regprocedure('public._expense_creator(uuid)') IS NOT NULL
UNION ALL SELECT '_expense_may_change_payer(uuid,uuid)', to_regprocedure('public._expense_may_change_payer(uuid,uuid)') IS NOT NULL;

-- 3. Payments not in their trip's currency (record_payment only writes the trip currency; old rows stay and the ledger ignores them). Safe if: count 0 (a non-zero count is not a blocker, just known).
SELECT count(*) AS payments_in_other_currency
FROM public.settlements s JOIN public.trips t ON t.id = s.trip_id
WHERE s.currency IS NOT NULL AND s.currency <> coalesce(t.base_currency, 'GBP');

-- 4. Frozen trips (record_payment and restore_expense refuse on these; they are listed so nobody is surprised). Safe if: any answer; this is information.
SELECT t.id, t.name, t.settlement_snapshot_at FROM public.trips t WHERE t.settlement_snapshot IS NOT NULL ORDER BY t.settlement_snapshot_at;

-- 5. Payments marked paid and waiting for the receiver, per trip (a hand-recorded payment sits beside these). Safe if: any answer; information.
SELECT s.trip_id, count(*) AS marked_paid FROM public.settlements s WHERE s.status = 'marked_paid' GROUP BY s.trip_id ORDER BY 2 DESC;

-- 6. guard_settlement_insert is replaced by the migration. Safe if: body_md5 = ca840dd689ed903960006fe84164433c  (the body in supabase/baseline/20261221000000_baseline_functions.sql, text between "AS $function$" and "$function$;").
-- Any other value means the live body drifted: read it before it is overwritten.
SELECT md5(p.prosrc) AS body_md5, md5(p.prosrc) = 'ca840dd689ed903960006fe84164433c' AS matches_baseline
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'guard_settlement_insert';

-- 7. Expenses deleted so far. Safe if: any answer; information. Delete rows written BEFORE this migration have no items or claims, so a deleted itemised receipt among them cannot be restored (a plain expense can).
SELECT count(*) AS delete_rows,
       count(*) FILTER (WHERE (h.before ->> 'ai_parsed') = 'true') AS deleted_itemised_receipts_that_cannot_be_restored
FROM public.expense_history h WHERE h.action = 'delete';
