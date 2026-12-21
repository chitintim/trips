# Ledger before/after comparison (read-only)

Shows, per trip and person, the balance under the OLD client maths (`legacy/balances.ts`, the code before the ledger rule) and the NEW rule (`supabase/functions/_shared/money/balances.ts`), so every changed penny is listed before release. It only runs SELECTs (a guard refuses anything else) inside a read-only transaction and writes nothing to the database.

## Run
Self-test (no network): `npx -y deno run -A --no-lock --node-modules-dir=none scripts/ledger-compare/compare.ts --self-test`

Live, read-only (needs a logged-in Supabase CLI; no credentials are read or printed):
`npx -y deno run -A --no-lock --node-modules-dir=none scripts/ledger-compare/compare.ts --fetch --save /tmp/dump.json --out /tmp/ledger-report`
Re-run offline on a saved dump: `... compare.ts --from-json /tmp/dump.json --out DIR`. The dump and report contain names and money: keep them local.

## Columns (minor units of the trip base currency: pence, yen, fils)
- old / new: net balance (positive = owed money) under the old and new rule. change = new - old; blank means identical.
- old SQL guard: `trip_participant_balance_minor` as it is live today (the "remove person" guard); blank if not fetched.
- stored snapshot: the trip's frozen `settlement_snapshot` balance, converted to minor units.

## Reading it
- Every trip line shows old sum and new sum. New must be 0 for every trip (the summary says "every new sum zero").
- A person is "changed" when change is not blank. Expect small changes (a few minor units) on foreign-currency trips, and larger ones only where splits did not add up to the amount or an expense has no splits.
- Frozen trips are marked FROZEN. Their stored snapshot and payments are never rewritten; live old/new figures are display only. Compare the snapshot column with old/new to see what a viewer would notice.
- Expenses without an exchange rate are counted per trip; they stay left out in both rules.
