-- Undoes 20261223130000_payment_handles.sql. THE SAVED HANDLES ARE LOST (export the table first if any exist). users.payment_details is untouched.
-- The new front end then shows only the free-text details and cannot save handles; put the previous front end back as well.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS trigger_note_payment_details_change ON public.users;
DROP FUNCTION IF EXISTS public.note_payment_details_change();
DROP FUNCTION IF EXISTS public.set_payment_handles(jsonb);
DROP TABLE IF EXISTS public.payment_handles;
DROP FUNCTION IF EXISTS public.shares_active_trip_with(uuid);
DROP FUNCTION IF EXISTS public.payment_handles_valid(jsonb);
COMMIT;
