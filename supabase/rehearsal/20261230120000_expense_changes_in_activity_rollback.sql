-- ROLLBACK of 20261230120000_expense_changes_in_activity. Lines already written stay (the app words them, or says "Something changed on the trip"); the "question"
-- marks stay too (nothing before this reads them).
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS zz_log_expense_activity ON public.expense_history;
DROP FUNCTION IF EXISTS public.log_expense_activity();
DROP POLICY IF EXISTS "Expense lines are for those on the trip" ON public.activity_feed;
NOTIFY pgrst, 'reload schema';
COMMIT;
