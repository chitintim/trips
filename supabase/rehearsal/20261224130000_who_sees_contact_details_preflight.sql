-- Read-only. Run before applying 20261224130000_who_sees_contact_details.sql (after 20261224120000 and the contact hotfix). Nothing to set: the cut-off is the documented
-- constant 2026-12-24 02:40:34+00 (the apply itself must state it, see the migration). Expected: every boolean true, hotfix_recorded included. The rest are counts to TELL THE OWNER
-- (no name, address or detail is read out):
--   participant_rows_before_cutoff / participant_rows_after_cutoff     every participant row, removed and left included;
--   after_cutoff_without_own_action                                    of the rows made after it, those with no invitation use and not the trip's maker (they count as added only);
--   participants_active / participants_grandfathered   places on trips now, and those counted as joined because they were there before the hotfix;
--   participants_made_after_hotfix                     places made since;
--   participants_not_yet_joined                        of the active ones, those the migration leaves as "added by somebody else": until that person uses the trip's link or replies
--                                                      that they are coming or might come, nobody reads their payment details or address through it and they get no email from it;
--   not_yet_joined_on_coming_trips                     the same, on trips that have not ended and are not archived (the reminders that stop);
--   people_with_handles / people_with_free_text        who has saved a way to be paid;
--   pairs_that_see_today / pairs_that_lose_sight       (viewer, owner of details) pairs: today everybody active on a shared trip can read the handles; how many of those stop.
--   The free text and the email address stay readable from the users row until the last step (20261224190000).
WITH cut AS (
  SELECT timestamptz '2026-12-24 02:40:34+00' AS at
), before_hotfix AS (
  SELECT p.trip_id, p.user_id, p.active FROM public.trip_participants p, cut
   WHERE p.created_at < cut.at AND NOT EXISTS (
      SELECT 1 FROM public.activity_feed a
       WHERE a.trip_id = p.trip_id AND a.verb = 'participant_joined' AND a.metadata ->> 'via' = 'organiser' AND a.metadata ->> 'user_id' = p.user_id::text
         AND a.actor IS DISTINCT FROM p.user_id AND a.created_at >= cut.at
         AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = a.trip_id AND o.user_id = a.actor AND o.role::text = 'organizer'
                      UNION ALL SELECT 1 FROM public.users o WHERE o.id = a.actor AND o.role::text = 'admin'))
), joined AS (
  SELECT b.trip_id, b.user_id FROM before_hotfix b
  UNION
  SELECT p.trip_id, p.user_id FROM public.trip_participants p
   WHERE EXISTS (SELECT 1 FROM public.invitation_redemptions r WHERE r.trip_id = p.trip_id AND r.user_id = p.user_id)
      OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p.trip_id AND t.created_by = p.user_id)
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
  EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations m WHERE m.version = '20261223147000') AS hotfix_recorded,
  (SELECT at FROM cut) AS cutoff,
  (SELECT count(*) FROM public.trip_participants p, cut WHERE p.created_at < cut.at) AS participant_rows_before_cutoff,
  (SELECT count(*) FROM public.trip_participants p, cut WHERE p.created_at >= cut.at) AS participant_rows_after_cutoff,
  (SELECT count(*) FROM public.trip_participants p, cut WHERE p.created_at >= cut.at AND NOT EXISTS (SELECT 1 FROM joined j WHERE j.trip_id = p.trip_id AND j.user_id = p.user_id)) AS after_cutoff_without_own_action,
  NOT has_table_privilege('authenticated', 'public.trip_participants', 'INSERT') AS hotfix_applied,
  (SELECT count(*) FROM (VALUES
      ('public.redeem_invitation(text)', 'fc69eb3e084b41a690ba8ee7d91be227'), ('public.list_addable_people(uuid)', 'f890d2fb8e6e90d7087f9fa656f1a343'),
      ('public._leave_blockers(uuid,uuid)', '10483a367aa7f1fcb6693ebb453e63c8'), ('public._account_blockers(uuid)', '536a6cae46022ba5002d6e2d220bae53'),
      ('public.guard_participant_removal()', '9275d4bfa690770cd727ca25c771267f'), ('public.shares_trip_with(uuid)', '8bb7d59444fd0bc48cc116552ffb9b8e'),
      ('public._can_read_trip_private(uuid)', '5ef0009c120bba24ee644fb9628950bc')) AS x(f, m)
    WHERE (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(x.f)) IS DISTINCT FROM x.m) = 0 AS replaced_functions_as_expected,
  to_regclass('public.payment_handles') IS NOT NULL AS handles_applied,
  EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'payment_handles' AND policyname = 'Payment handles readable by self and active co-participants') AS policy_is_expected,
  to_regprocedure('public.can_see_payment_details(uuid)') IS NULL AND to_regprocedure('public.get_payees(uuid[])') IS NULL AND to_regprocedure('public.get_trip_emails(uuid)') IS NULL
    AND to_regprocedure('public.get_my_profile()') IS NULL AND to_regprocedure('public.list_users_for_admin()') IS NULL AND to_regclass('public.trip_joins') IS NULL AS functions_free,
  to_regprocedure('public.is_active_user()') IS NOT NULL AS deleted_guard_present,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.join_trip_via_link(text,uuid)')) = 'ffdc01bc0d8655fd8d25532377eab952' AS join_link_is_expected,
  (SELECT count(*) FROM public.trip_participants WHERE active) AS participants_active,
  (SELECT count(*) FROM before_hotfix WHERE active) AS participants_grandfathered,
  (SELECT count(*) FROM public.trip_participants p, cut WHERE p.active AND p.created_at >= cut.at) AS participants_made_after_hotfix,
  (SELECT count(*) FROM left_over) AS participants_not_yet_joined,
  (SELECT count(*) FROM left_over l JOIN public.trips t ON t.id = l.trip_id WHERE t.archived_at IS NULL AND t.end_date >= current_date) AS not_yet_joined_on_coming_trips,
  (SELECT count(*) FROM public.payment_handles WHERE handles <> '{}'::jsonb) AS people_with_handles,
  (SELECT count(*) FROM public.users WHERE payment_details IS NOT NULL AND deleted_at IS NULL) AS people_with_free_text,
  (SELECT count(*) FROM today) AS pairs_that_see_today,
  (SELECT count(*) FROM (SELECT * FROM today EXCEPT SELECT * FROM after) x) AS pairs_that_lose_sight;
