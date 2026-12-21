-- PRE-FLIGHT for 20261221130000_ledger_v2.sql. READ-ONLY (SELECTs only). Run before applying; every row is "what the migration will meet".
-- Frozen snapshots are stored text and never change, so nothing is computed against them here.

-- 1. Payments NOT in their trip's currency (the new trigger refuses new ones; these old rows stay, and the ledger now ignores them). Expect 0.
SELECT s.id, s.trip_id, s.currency, t.base_currency, s.amount, s.status
FROM public.settlements s JOIN public.trips t ON t.id = s.trip_id
WHERE s.currency IS NOT NULL AND s.currency <> coalesce(t.base_currency, 'GBP');

-- 2. Expenses in another currency with NO rate (freeze will refuse until each gets one). Listed per trip.
SELECT e.trip_id, e.id AS expense_id, e.description, e.currency, e.amount, e.payment_date
FROM public.expenses e JOIN public.trips t ON t.id = e.trip_id
WHERE e.currency IS DISTINCT FROM coalesce(t.base_currency, 'GBP') AND e.fx_rate IS NULL
ORDER BY e.trip_id, e.payment_date;

-- 3. Plain expenses whose splits do not add up to the amount (the new rule shares the base total in proportion; the ledger changes for these). The live count was 26.
SELECT e.trip_id, e.id AS expense_id, e.description, e.currency, e.amount, sum(s.amount) AS splits_sum, e.amount - sum(s.amount) AS difference
FROM public.expenses e JOIN public.expense_splits s ON s.expense_id = e.id
WHERE NOT (coalesce(e.ai_parsed, false) AND coalesce(e.status::text, '') <> '' AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id))
GROUP BY e.trip_id, e.id, e.description, e.currency, e.amount
HAVING abs(e.amount - sum(s.amount)) > 0.005
ORDER BY abs(e.amount - sum(s.amount)) DESC;

-- 4. Plain expenses with NO split rows (the new rule makes the payer carry them, so they net to nothing). The live count was 2.
SELECT e.trip_id, e.id AS expense_id, e.description, e.currency, e.amount, e.paid_by
FROM public.expenses e
WHERE NOT EXISTS (SELECT 1 FROM public.expense_splits s WHERE s.expense_id = e.id)
  AND NOT (coalesce(e.ai_parsed, false) AND coalesce(e.status::text, '') <> '' AND EXISTS (SELECT 1 FROM public.expense_line_items li WHERE li.expense_id = e.id));

-- 5. Frozen trips (their stored snapshots stay as they are; carryover and base-currency changes are refused for clients from now on).
SELECT t.id, t.name, t.base_currency, t.settlement_snapshot_at FROM public.trips t WHERE t.settlement_snapshot IS NOT NULL ORDER BY t.settlement_snapshot_at;

-- 6. Carryovers in a currency other than their trip's (they are shown as "not included" and stay out of the ledger).
SELECT c.id, c.trip_id, c.currency, t.base_currency, c.amount
FROM public.settlement_carryovers c JOIN public.trips t ON t.id = c.trip_id
WHERE c.currency <> coalesce(t.base_currency, 'GBP');

-- 7. Which currencies the settlements use, per trip currency.
SELECT coalesce(t.base_currency, 'GBP') AS trip_currency, coalesce(s.currency, '(null)') AS payment_currency, count(*) AS payments
FROM public.settlements s JOIN public.trips t ON t.id = s.trip_id GROUP BY 1, 2 ORDER BY 1, 2;

-- 8. The widest rate stored: decimals (the ledger reads rates exactly, however many) and the extremes.
SELECT max(scale(e.fx_rate)) AS max_rate_decimals, min(e.fx_rate) AS min_rate, max(e.fx_rate) AS max_rate, count(*) FILTER (WHERE e.fx_rate <= 0) AS non_positive_rates
FROM public.expenses e WHERE e.fx_rate IS NOT NULL;

-- 9. The column types the rule relies on (amounts and rates exact numerics; a narrow scale would round on storage).
SELECT table_name, column_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns
WHERE table_schema = 'public' AND ((table_name = 'expenses' AND column_name IN ('amount', 'fx_rate', 'base_currency_amount'))
   OR (table_name = 'expense_splits' AND column_name IN ('amount', 'base_currency_amount')) OR (table_name = 'expense_item_claims' AND column_name = 'amount_owed')
   OR (table_name = 'settlements' AND column_name = 'amount') OR (table_name = 'settlement_carryovers' AND column_name = 'amount'))
ORDER BY table_name, column_name;

-- 10. freeze_settlements: exactly one overload, and it is the receipt-claims version the migration extends (true / 1 expected).
SELECT count(*) AS overloads, bool_and(prosrc LIKE '%unclaimed_receipts%') AS has_unclaimed_guard, bool_or(prosrc LIKE '%stale_ledger%') AS already_v3
FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'freeze_settlements';

-- 11. Triggers the migration adds must not exist under other definitions yet (0 rows expected on a first run).
SELECT tgname, tgrelid::regclass FROM pg_trigger
WHERE NOT tgisinternal AND tgname IN ('trigger_guard_settlement_currency', 'trigger_guard_frozen_carryover', 'trigger_guard_frozen_base_currency');
