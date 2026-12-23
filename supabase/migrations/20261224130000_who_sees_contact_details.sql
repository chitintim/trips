SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Who sees payment details and email addresses (fourth batch, review 115 section 2).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   * Payment handles (payment_handles) are readable by yourself, and by somebody who has an active place on a trip with you AND is either going on that trip (or the trip does not ask
--     "Are you coming?") or has money on it (paid an expense, is in a split or a claim, or is on either side of a payment or a carried-over balance). Being an organiser gives no extra
--     right. So somebody who only opened an invite link, sits on the waitlist, is not sure, has not replied or said no, and has no money on the trip, no longer reads them.
--   * get_payees(ids): the handles AND the older free-text field (users.payment_details, which can hold bank details), only for people who pass that rule.
--   * get_trip_emails(trip): the addresses of the people on a trip, for its active organisers and site admins only.
--   * get_my_profile(): your own whole row. list_users_for_admin(): every row, site admins only.
--   * A deleted account's left-over sign-in gets nothing from any of them.
--
-- WHAT DOES NOT CHANGE YET: the users row itself. Anybody active on a shared trip can still read a person's address and free-text field straight from the table, because the app that is
-- live today reads whole rows. Closing that is a LATER step with its own approval, at least 7 days after the new app is live: supabase/drafts/users_column_lockdown.sql.draft.
--
-- OLD SCREENS keep working: they read the same tables; for somebody who does not pass the rule the handles simply come back empty.
-- DEPENDS ON: 20261223120000 (is_active_user) and 20261223130000 (payment_handles). NOT on the money lockdown: before or after it.
-- REPLACES: the SELECT policy of payment_handles. No function body is replaced.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261224130000_who_sees_contact_details_rollback.sql.

DO $$
BEGIN
  IF to_regclass('public.payment_handles') IS NULL OR to_regprocedure('public.set_payment_handles(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'contact details: apply 20261223130000 (payment handles) first';
  END IF;
  IF to_regprocedure('public.is_active_user()') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL OR to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'contact details: the helpers of the third release are missing; this is not the expected database';
  END IF;
  IF to_regclass('public.settlement_carryovers') IS NULL OR to_regclass('public.expense_item_claims') IS NULL THEN
    RAISE EXCEPTION 'contact details: the money tables are not the expected ones';
  END IF;
  IF to_regprocedure('public.can_see_payment_details(uuid)') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'payment_handles' AND policyname = 'Payment handles readable by self and active co-participants') THEN
    RAISE EXCEPTION 'contact details: payment_handles does not have the read rule this file replaces; look at it before applying';
  END IF;
END
$$;

-- "you" is the signed-in person; p_owner is whose details are asked for. No other argument, so nobody can ask on somebody else's behalf.
CREATE OR REPLACE FUNCTION public.can_see_payment_details(p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user() AND (p_owner = auth.uid() OR EXISTS (
    SELECT 1
    FROM public.trip_participants me
    JOIN public.trip_participants them ON them.trip_id = me.trip_id AND them.user_id = p_owner AND them.active
    JOIN public.trips t ON t.id = me.trip_id
    WHERE me.user_id = auth.uid() AND me.active
      AND (t.confirmation_enabled IS NOT TRUE
        OR me.confirmation_status::text = 'confirmed'
        OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.trip_id = t.id AND e.paid_by = me.user_id)
        OR EXISTS (SELECT 1 FROM public.expenses e JOIN public.expense_splits s ON s.expense_id = e.id WHERE e.trip_id = t.id AND s.user_id = me.user_id)
        OR EXISTS (SELECT 1 FROM public.expenses e JOIN public.expense_item_claims c ON c.expense_id = e.id WHERE e.trip_id = t.id AND c.user_id = me.user_id)
        OR EXISTS (SELECT 1 FROM public.settlements p WHERE p.trip_id = t.id AND (p.from_user_id = me.user_id OR p.to_user_id = me.user_id))
        OR EXISTS (SELECT 1 FROM public.settlement_carryovers k WHERE k.trip_id = t.id AND (k.from_user_id = me.user_id OR k.to_user_id = me.user_id)))))
$$;

DROP POLICY IF EXISTS "Payment handles readable by self and active co-participants" ON public.payment_handles;
DROP POLICY IF EXISTS "Payment handles readable by those who may pay" ON public.payment_handles;
CREATE POLICY "Payment handles readable by those who may pay" ON public.payment_handles FOR SELECT TO authenticated
  USING (public.can_see_payment_details(user_id));

CREATE OR REPLACE FUNCTION public.get_payees(p_ids uuid[])
RETURNS TABLE (user_id uuid, handles jsonb, payment_details jsonb, added_at timestamptz, changed_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF cardinality(p_ids) > 50 THEN
    RAISE EXCEPTION 'Ask for at most 50 people at a time.' USING ERRCODE = '22023', HINT = 'too_many';
  END IF;
  RETURN QUERY
    SELECT u.id, h.handles, u.payment_details, h.added_at, h.changed_at
    FROM public.users u
    LEFT JOIN public.payment_handles h ON h.user_id = u.id
    WHERE u.id = ANY (p_ids) AND u.deleted_at IS NULL AND public.can_see_payment_details(u.id);
END
$$;

-- people on the trip now (not removed, not left), for its organisers and site admins
CREATE OR REPLACE FUNCTION public.get_trip_emails(p_trip_id uuid)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NOT (coalesce(public.is_admin(auth.uid()), false) OR coalesce(public.is_trip_organizer(p_trip_id, auth.uid()), false)) THEN
    RAISE EXCEPTION 'Only an organiser can see email addresses.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
  RETURN QUERY
    SELECT u.id, u.email::text
    FROM public.trip_participants tp
    JOIN public.users u ON u.id = tp.user_id AND u.deleted_at IS NULL
    WHERE tp.trip_id = p_trip_id AND tp.active;
END
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS SETOF public.users
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  RETURN QUERY SELECT u.* FROM public.users u WHERE u.id = auth.uid();
END
$$;

CREATE OR REPLACE FUNCTION public.list_users_for_admin()
RETURNS SETOF public.users
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NOT coalesce(public.is_admin(auth.uid()), false) THEN
    RAISE EXCEPTION 'Only a site admin can see this list.' USING ERRCODE = '42501', HINT = 'not_admin';
  END IF;
  RETURN QUERY SELECT u.* FROM public.users u ORDER BY u.created_at DESC, u.id;
END
$$;

REVOKE ALL ON FUNCTION public.can_see_payment_details(uuid), public.get_payees(uuid[]), public.get_trip_emails(uuid), public.get_my_profile(), public.list_users_for_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_payment_details(uuid), public.get_payees(uuid[]), public.get_trip_emails(uuid), public.get_my_profile(), public.list_users_for_admin() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
