-- Undoes 20261224130000_who_sees_contact_details.sql. No data is touched. Payment handles become readable by everybody active on a shared trip again.
-- The app then reads the handles and the free text the old way (the functions are gone). Do NOT run it after the users column lockdown draft has been applied.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP POLICY IF EXISTS "Payment handles readable by those who may pay" ON public.payment_handles;
DROP POLICY IF EXISTS "Payment handles readable by self and active co-participants" ON public.payment_handles;
CREATE POLICY "Payment handles readable by self and active co-participants"
  ON public.payment_handles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.shares_active_trip_with(user_id));
DROP FUNCTION IF EXISTS public.get_payees(uuid[]);
DROP FUNCTION IF EXISTS public.get_trip_emails(uuid);
DROP FUNCTION IF EXISTS public.get_my_profile();
DROP FUNCTION IF EXISTS public.list_users_for_admin();
DROP FUNCTION IF EXISTS public.can_see_payment_details(uuid);
NOTIFY pgrst, 'reload schema';
COMMIT;
