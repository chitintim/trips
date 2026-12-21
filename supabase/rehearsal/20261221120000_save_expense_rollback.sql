-- ROLLBACK of 20261221120000_save_expense.sql. Removes the history triggers, the payer guard, save_expense and its helpers. Paste as ONE batch. Nothing here changes an expense.
-- After it the deployed app (which writes expenses and splits directly) keeps working exactly as it did before the migration: no history is written and nobody is stopped from
-- changing the payer. The new front end calls save_expense, so roll the front end back first (or at the same time), or its "Save" fails until the migration is applied again.
-- Safe to run twice (IF EXISTS everywhere). The history table is KEPT unless you remove the comment marks on the last block (see there).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- the four triggers (three on expenses, one on trips)
DROP TRIGGER IF EXISTS trg_log_expense_change ON public.expenses;
DROP TRIGGER IF EXISTS trg_log_expense_delete ON public.expenses;
DROP TRIGGER IF EXISTS trg_guard_expense_payer_change ON public.expenses;
DROP TRIGGER IF EXISTS trg_purge_expense_history ON public.trips;

-- the functions (the helper that uses another helper goes first)
DROP FUNCTION IF EXISTS public.save_expense(jsonb, jsonb, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.log_expense_change();
DROP FUNCTION IF EXISTS public.guard_expense_payer_change();
DROP FUNCTION IF EXISTS public.purge_expense_history_of_deleted_trip();
DROP FUNCTION IF EXISTS public._expense_may_change_payer(uuid, uuid);
DROP FUNCTION IF EXISTS public._expense_creator(uuid);

-- OPTIONAL, ONLY IF YOU ALSO WANT THE RECORDED HISTORY GONE (it is the only record of who changed what; a re-apply of the migration keeps using the table if it is still there).
-- Remove the two leading dashes of the next line to delete the table and everything in it:
-- DROP TABLE IF EXISTS public.expense_history;

NOTIFY pgrst, 'reload schema';
COMMIT;
