-- Read-only pre-flight for 20261223147000_contact_exposure_hotfix.sql. ONE statement, counts only: no name, address or id is returned.
--
-- STATE. Before the first apply: client_insert_grant = true, public_avatar_policy = 1, own_avatar_policy = 0, other_object_read_policies = 0.
--
-- HAS THE HOLE BEEN USED? "added" = a row on a trip for somebody who is not the trip's creator. The flagged columns narrow that down:
--   no_join_record      nothing says the app's add function, a trip link or an invitation put them there
--   silent              ... and the person has never done anything on that trip (no activity, vote, choice, tick, message or receipt answer;
--                       reply still "no reply")
--   silent_strangers    ... and they share no other trip with the trip's creator, and the creator is not the site admin.  <- the signature of the attack
--   strangers_trips_90d trips behind silent_strangers whose row is under 90 days old
--   no_join_record_since_second_release  rows with no join record made after the app stopped inserting directly (2026-12-22 15:00 UTC): expect 0
-- Rows from before the second release with no join record are expected (the old app inserted directly and wrote no record).
-- LIMITS: a zero is not proof. A trip that was deleted took its rows with it, an organiser can write activity lines by hand, and a person who was
-- later seen together on another trip no longer counts as a stranger.
WITH added AS (
  SELECT p.trip_id, p.user_id, p.created_at, p.confirmation_status, t.created_by
  FROM public.trip_participants p JOIN public.trips t ON t.id = p.trip_id
  WHERE p.user_id IS DISTINCT FROM t.created_by
), unrecorded AS (
  SELECT a.* FROM added a
  WHERE NOT EXISTS (SELECT 1 FROM public.activity_feed f WHERE f.trip_id = a.trip_id AND f.verb = 'participant_joined' AND f.metadata ->> 'user_id' = a.user_id::text)
    AND NOT EXISTS (SELECT 1 FROM public.invitation_redemptions r WHERE r.trip_id = a.trip_id AND r.user_id = a.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.invitations i WHERE i.trip_id = a.trip_id AND i.used_by = a.user_id)
), silent AS (
  SELECT u.* FROM unrecorded u
  WHERE u.confirmation_status = 'pending'
    AND NOT EXISTS (SELECT 1 FROM public.activity_feed f WHERE f.trip_id = u.trip_id AND f.actor = u.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.option_votes v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id WHERE s.trip_id = u.trip_id AND v.user_id = u.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.selections v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id WHERE s.trip_id = u.trip_id AND v.user_id = u.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.trip_action_completions c WHERE c.trip_id = u.trip_id AND c.user_id = u.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.trip_chat_messages m WHERE m.trip_id = u.trip_id AND m.user_id = u.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses r JOIN public.expenses e ON e.id = r.expense_id WHERE e.trip_id = u.trip_id AND r.user_id = u.user_id)
), strangers AS (
  SELECT s.* FROM silent s
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants a JOIN public.trip_participants b ON b.trip_id = a.trip_id
                    WHERE a.user_id = s.created_by AND b.user_id = s.user_id AND a.trip_id <> s.trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.users w WHERE w.id = s.created_by AND w.role::text = 'admin')
)
SELECT
  has_table_privilege('authenticated', 'public.trip_participants', 'INSERT') AS client_insert_grant,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Avatar images are publicly readable') AS public_avatar_policy,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can read their own avatar') AS own_avatar_policy,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND cmd IN ('SELECT', 'ALL') AND permissive = 'PERMISSIVE'
     AND policyname NOT IN ('Avatar images are publicly readable', 'Users can read their own avatar') AND coalesce(qual, '') !~ 'bucket_id = ''receipts''') AS other_object_read_policies,
  (SELECT count(*) FROM added) AS added,
  (SELECT count(*) FROM unrecorded) AS no_join_record,
  (SELECT count(*) FROM silent) AS silent,
  (SELECT count(*) FROM strangers) AS silent_strangers,
  (SELECT count(DISTINCT trip_id) FROM strangers WHERE created_at > now() - interval '90 days') AS strangers_trips_90d,
  (SELECT count(*) FROM unrecorded WHERE created_at > timestamptz '2026-12-22 15:00+00') AS no_join_record_since_second_release,
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'avatars') AS avatar_objects,
  (SELECT count(*) FROM public.trips WHERE is_public) AS public_trips,
  (SELECT count(*) FROM public.users WHERE payment_details IS NOT NULL) AS people_with_payment_text,
  (SELECT count(*) FROM public.payment_handles) AS people_with_handles;
