-- ROLLBACK for 20261223120000_data_rights.sql (package T4). Paste as ONE batch in the SQL editor.
-- Puts the old profile/sign-in cascade back and drops the new triggers and functions. KEPT on purpose: the columns (deleted_at, is_test, time_zone_manual), the
-- account_deletions table and every anonymised row. The foreign key is added NOT VALID because anonymised rows have no sign-in account any more.
-- Turn the delete-account function off (or delete it) first: without these functions it only returns an error.
-- list_addable_people and set_my_time_zone keep their new bodies (they behave the same as before for accounts that are not deleted or chosen by hand).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TRIGGER IF EXISTS on_auth_user_deleted ON auth.users;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_id_fkey;
ALTER TABLE public.users ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
DROP TRIGGER IF EXISTS guard_account_columns ON public.users;
DROP TRIGGER IF EXISTS sync_snapshot_names ON public.users;
DROP TRIGGER IF EXISTS guard_deleted_participant ON public.trip_participants;
DROP FUNCTION IF EXISTS public.delete_account(uuid, uuid);
DROP FUNCTION IF EXISTS public.account_deletion_check();
DROP FUNCTION IF EXISTS public._account_blockers(uuid);
DROP FUNCTION IF EXISTS public._account_is_test_only(uuid);
DROP FUNCTION IF EXISTS public._account_kept_receipts(uuid);
DROP FUNCTION IF EXISTS public._account_trip_ids(uuid);
DROP FUNCTION IF EXISTS public.handle_auth_user_deleted();
DROP FUNCTION IF EXISTS public.guard_account_columns();
DROP FUNCTION IF EXISTS public.sync_snapshot_names();
DROP FUNCTION IF EXISTS public.guard_deleted_participant();
NOTIFY pgrst, 'reload schema';
COMMIT;
