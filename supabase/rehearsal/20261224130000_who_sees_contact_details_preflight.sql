-- Read-only. Run before applying 20261224130000_who_sees_contact_details.sql (after 20261224120000). Expected: every boolean true. The rest are counts to TELL THE OWNER (no name,
-- address or detail is read out):
--   participants_active                    places on trips now;
--   participants_not_yet_joined            of those, how many the migration leaves as "added by somebody else, nothing done on it yet": until that person does something on the trip,
--                                          nobody reads their payment details or address through it and they get no email arising from it (reminders included);
--   not_yet_joined_on_coming_trips         the same, on trips that have not ended and are not archived (the reminders that stop);
--   people_with_handles / people_with_free_text   who has saved a way to be paid;
--   pairs_that_see_today / pairs_that_lose_sight  (viewer, owner of details) pairs: today everybody active on a shared trip can read the handles; how many of those stop after this.
--   The free text and the email address stay readable from the users row until the later lockdown.
WITH own(trip_id, user_id) AS (
    SELECT tp.trip_id, tp.user_id FROM public.trip_participants tp
     WHERE tp.reply_set_by IS NULL AND (coalesce(tp.confirmation_status::text, 'pending') <> 'pending' OR tp.confirmation_note IS NOT NULL OR coalesce(tp.conditional_type::text, 'none') <> 'none')
    UNION ALL SELECT t.id, t.created_by FROM public.trips t
    UNION ALL SELECT h.trip_id, h.actor FROM public.expense_history h
    -- an expense older than the history: its payer is taken to have recorded it
    UNION ALL SELECT e.trip_id, e.paid_by FROM public.expenses e WHERE NOT EXISTS (SELECT 1 FROM public.expense_history h WHERE h.expense_id = e.id AND h.action = 'create')
    UNION ALL SELECT p.trip_id, p.created_by FROM public.settlements p
    UNION ALL SELECT e.trip_id, coalesce(c.created_by, c.user_id) FROM public.expense_item_claims c JOIN public.expenses e ON e.id = c.expense_id
    UNION ALL SELECT e.trip_id, r.user_id FROM public.expense_claim_responses r JOIN public.expenses e ON e.id = r.expense_id
    UNION ALL SELECT n.trip_id, n.user_id FROM public.trip_notes n
    UNION ALL SELECT s.trip_id, c.user_id FROM public.comments c JOIN public.planning_sections s ON s.id = coalesce(c.section_id, (SELECT o.section_id FROM public.options o WHERE o.id = c.option_id))
    UNION ALL SELECT s.trip_id, v.user_id FROM public.option_votes v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id
    UNION ALL SELECT s.trip_id, v.user_id FROM public.selections v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id
    UNION ALL SELECT s.trip_id, q.user_id FROM public.question_passes q JOIN public.planning_sections s ON s.id = q.section_id
    UNION ALL SELECT v.trip_id, v.created_by FROM public.trip_timeline_events v
    UNION ALL SELECT a.trip_id, a.user_id FROM public.trip_action_completions a
    UNION ALL SELECT k.trip_id, k.done_by FROM public.trip_checklists k
    UNION ALL SELECT r.trip_id, r.user_id FROM public.invitation_redemptions r
    UNION ALL SELECT i.trip_id, i.used_by FROM public.invitations i
), joined AS (
  SELECT DISTINCT p.trip_id, p.user_id FROM public.trip_participants p JOIN own o ON o.trip_id = p.trip_id AND o.user_id = p.user_id
   WHERE p.left_at IS NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.user_id)
), left_over AS (
  SELECT p.trip_id, p.user_id FROM public.trip_participants p
   WHERE p.active AND NOT EXISTS (SELECT 1 FROM joined j WHERE j.trip_id = p.trip_id AND j.user_id = p.user_id)
), owners AS (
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
  JOIN joined j ON j.trip_id = them.trip_id AND j.user_id = them.user_id
  JOIN owners o ON o.id = them.user_id
  JOIN public.trips t ON t.id = me.trip_id
  WHERE me.active AND me.user_id <> o.id
    AND (me.role::text = 'organizer' OR t.confirmation_enabled IS NOT TRUE OR me.confirmation_status::text = 'confirmed')
)
SELECT
  to_regclass('public.payment_handles') IS NOT NULL AS handles_applied,
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payment_handles' AND policyname = 'Payment handles readable by self and active co-participants') AS policy_is_expected,
  to_regprocedure('public.can_see_payment_details(uuid)') IS NULL AND to_regprocedure('public.get_payees(uuid[])') IS NULL AND to_regprocedure('public.get_trip_emails(uuid)') IS NULL
    AND to_regprocedure('public.get_my_profile()') IS NULL AND to_regprocedure('public.list_users_for_admin()') IS NULL AND to_regclass('public.trip_joins') IS NULL AS functions_free,
  to_regprocedure('public.is_active_user()') IS NOT NULL AS deleted_guard_present,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.join_trip_via_link(text,uuid)')) = 'ffdc01bc0d8655fd8d25532377eab952' AS join_link_is_expected,
  (SELECT count(*) FROM public.trip_participants WHERE active) AS participants_active,
  (SELECT count(*) FROM left_over) AS participants_not_yet_joined,
  (SELECT count(*) FROM left_over l JOIN public.trips t ON t.id = l.trip_id WHERE t.archived_at IS NULL AND t.end_date >= current_date) AS not_yet_joined_on_coming_trips,
  (SELECT count(*) FROM public.payment_handles WHERE handles <> '{}'::jsonb) AS people_with_handles,
  (SELECT count(*) FROM public.users WHERE payment_details IS NOT NULL AND deleted_at IS NULL) AS people_with_free_text,
  (SELECT count(*) FROM today) AS pairs_that_see_today,
  (SELECT count(*) FROM (SELECT * FROM today EXCEPT SELECT * FROM after) x) AS pairs_that_lose_sight;
