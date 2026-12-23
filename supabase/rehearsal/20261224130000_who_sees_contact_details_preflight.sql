-- Read-only. Run before applying 20261224130000_who_sees_contact_details.sql. Expected: every boolean true. The rest are counts to TELL THE OWNER (no name, address or detail is read out):
--   people_with_handles / people_with_free_text   who has saved a way to be paid;
--   pairs_that_see_today / pairs_that_lose_sight  (viewer, owner of details) pairs: today everybody active on a shared trip can read the handles; how many of those stop after this.
--   The free text and the email address stay readable from the users row until the later lockdown.
WITH owners AS (
  SELECT u.id FROM public.users u WHERE u.deleted_at IS NULL AND (u.payment_details IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_handles h WHERE h.user_id = u.id AND h.handles <> '{}'::jsonb))
), today AS (
  SELECT DISTINCT me.user_id AS viewer, o.id AS owner
  FROM public.trip_participants me
  JOIN public.trip_participants them ON them.trip_id = me.trip_id AND them.active
  JOIN owners o ON o.id = them.user_id
  WHERE me.active AND me.user_id <> o.id
), after AS (
  SELECT DISTINCT me.user_id AS viewer, o.id AS owner
  FROM public.trip_participants me
  JOIN public.trip_participants them ON them.trip_id = me.trip_id AND them.active
  JOIN owners o ON o.id = them.user_id
  JOIN public.trips t ON t.id = me.trip_id
  WHERE me.active AND me.user_id <> o.id
    AND (t.confirmation_enabled IS NOT TRUE OR me.confirmation_status::text = 'confirmed'
      OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.trip_id = t.id AND e.paid_by = me.user_id)
      OR EXISTS (SELECT 1 FROM public.expenses e JOIN public.expense_splits s ON s.expense_id = e.id WHERE e.trip_id = t.id AND s.user_id = me.user_id)
      OR EXISTS (SELECT 1 FROM public.expenses e JOIN public.expense_item_claims c ON c.expense_id = e.id WHERE e.trip_id = t.id AND c.user_id = me.user_id)
      OR EXISTS (SELECT 1 FROM public.settlements p WHERE p.trip_id = t.id AND (p.from_user_id = me.user_id OR p.to_user_id = me.user_id))
      OR EXISTS (SELECT 1 FROM public.settlement_carryovers k WHERE k.trip_id = t.id AND (k.from_user_id = me.user_id OR k.to_user_id = me.user_id)))
)
SELECT
  to_regclass('public.payment_handles') IS NOT NULL AS handles_applied,
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payment_handles' AND policyname = 'Payment handles readable by self and active co-participants') AS policy_is_expected,
  to_regprocedure('public.can_see_payment_details(uuid)') IS NULL AND to_regprocedure('public.get_payees(uuid[])') IS NULL AND to_regprocedure('public.get_trip_emails(uuid)') IS NULL
    AND to_regprocedure('public.get_my_profile()') IS NULL AND to_regprocedure('public.list_users_for_admin()') IS NULL AS functions_free,
  to_regprocedure('public.is_active_user()') IS NOT NULL AS deleted_guard_present,
  (SELECT count(*) FROM public.payment_handles WHERE handles <> '{}'::jsonb) AS people_with_handles,
  (SELECT count(*) FROM public.users WHERE payment_details IS NOT NULL AND deleted_at IS NULL) AS people_with_free_text,
  (SELECT count(*) FROM today) AS pairs_that_see_today,
  (SELECT count(*) FROM (SELECT * FROM today EXCEPT SELECT * FROM after) x) AS pairs_that_lose_sight;
