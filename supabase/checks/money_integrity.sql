-- Money integrity check. READ-ONLY: only SELECTs, safe to run on live with
--   npx -y supabase@latest db query --remote=<project-ref> --read-only -f supabase/checks/money_integrity.sql
-- (or paste it into the SQL editor). It returns ONE row per problem found, so zero rows means healthy.
--
-- Every expense is judged the way the app's own balance code judges it
-- (src/features/expenses/lib/balances.ts, isItemizedExpense, and the live function
-- trip_participant_balance_minor): an expense is "itemised" only when it is AI-parsed, has a status AND has
-- at least one line item. For an itemised receipt the money lives in the claims, so its splits are not
-- expected to add up to the amount; for every other expense the splits ARE the money.
--
-- Columns: problem, expense_id, trip_id, frozen, currency, amount, split_sum, difference_minor,
--          difference_pct, split_count, line_item_count, claim_count, ai_parsed, status, created_at, updated_at
--   problem = 'no_splits_or_lines'   a plain expense with no splits and no line items (it counts for nobody)
--           | 'splits_off_by_rounding' plain expense made before save_expense (2026-12-22 10:54:35 UTC), out by at most 1 minor unit per person:
--                                       old equal splits rounded to 2 decimals. Information only; the ledger shares the remainder out.
--           | 'splits_do_not_add_up'   plain expense out by more than that, or out at all and made since save_expense (which saves exact shares)
-- admin_health() judges the same way (20261223090000_known_gaps.sql): these two constants must stay in step.
--           | 'splits_off_sub_unit'    plain expense, splits differ by a fraction of a minor unit (e.g. JPY 0.05)
--           | 'itemised_without_claims' itemised receipt with no claims at all (nobody owes anything on it yet; expected
--                                       while a receipt is still being claimed, a problem only if it stays that way)
-- For a one-line health count (e.g. for admin_health()), wrap this query:
--   SELECT problem, count(*) FROM ( <this query without its ORDER BY> ) q GROUP BY problem;
-- The check prints amounts, so run it only as the owner / read-only role; never paste the output into a public place.

WITH exp_minor AS (
  -- Minor units per major unit. Inlined (not public.currency_exponent) because the read-only role cannot
  -- execute that function. Keep the lists in step with currency_exponent().
  SELECT e.*,
         (CASE
            WHEN upper(e.currency) IN ('BIF','CLP','DJF','GNF','ISK','JPY','KMF','KRW','PYG','RWF','UGX','UYI','VND','VUV','XAF','XOF','XPF') THEN 1
            WHEN upper(e.currency) IN ('BHD','IQD','JOD','KWD','LYD','OMR','TND') THEN 1000
            WHEN upper(e.currency) IN ('CLF','UYW') THEN 10000
            ELSE 100
          END)::numeric AS unit
  FROM public.expenses e
),
agg AS (
  SELECT e.id AS expense_id, e.trip_id, e.currency, e.amount, e.ai_parsed, e.status, e.created_at, e.updated_at, e.unit,
         (SELECT COALESCE(sum(s.amount), 0) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_sum,
         (SELECT count(*) FROM public.expense_splits s WHERE s.expense_id = e.id) AS split_count,
         (SELECT count(DISTINCT s.user_id) FROM public.expense_splits s WHERE s.expense_id = e.id) AS people,
         (SELECT count(*) FROM public.expense_line_items li WHERE li.expense_id = e.id) AS line_item_count,
         (SELECT count(*) FROM public.expense_item_claims c WHERE c.expense_id = e.id) AS claim_count
  FROM exp_minor e
),
judged AS (
  SELECT a.*,
         (COALESCE(a.ai_parsed, false) AND a.status IS NOT NULL AND a.line_item_count > 0) AS itemised,
         round((a.amount - a.split_sum) * a.unit) AS difference_minor
  FROM agg a
)
SELECT CASE
         WHEN NOT j.itemised AND j.split_count = 0 AND j.line_item_count = 0 THEN 'no_splits_or_lines'
         WHEN NOT j.itemised AND j.difference_minor = 0 THEN 'splits_off_sub_unit'
         WHEN NOT j.itemised AND j.created_at < timestamptz '2026-12-22 10:54:35+00' AND abs(j.difference_minor) <= greatest(j.people, 1) THEN 'splits_off_by_rounding'
         WHEN NOT j.itemised THEN 'splits_do_not_add_up'
         ELSE 'itemised_without_claims'
       END AS problem,
       j.expense_id, j.trip_id,
       (t.settlement_snapshot IS NOT NULL) AS frozen,
       j.currency, j.amount, j.split_sum, j.difference_minor,
       round(100 * (j.amount - j.split_sum) / NULLIF(j.amount, 0), 2) AS difference_pct,
       j.split_count, j.line_item_count, j.claim_count, j.ai_parsed, j.status, j.created_at, j.updated_at
FROM judged j
JOIN public.trips t ON t.id = j.trip_id
WHERE (NOT j.itemised AND (j.split_count = 0 AND j.line_item_count = 0 OR j.amount <> j.split_sum))
   OR (j.itemised AND j.claim_count = 0)
ORDER BY j.created_at;
