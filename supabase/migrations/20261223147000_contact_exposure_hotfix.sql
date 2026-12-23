-- HOTFIX: one signed-in person could read another's email address and payment details without that person doing anything.
--
-- 1. public.trip_participants accepted a direct INSERT from the creator of any trip (grant to anon/authenticated + a policy that looks only at
--    the writer), so anybody could put anybody on their own trip and then read them as a trip-mate. Every way the app adds a person is a
--    SECURITY DEFINER function with its own rule (create_trip_v2, add_trip_participant, join_trip_via_link, redeem_invitation); those and the
--    service role are not affected. The app has not written this table directly since the second release.
-- 2. The avatars bucket could be listed by anybody, signed out included; its folder names are user ids. The bucket is public, so picture links
--    do not use this policy and still load. A person can still read their own objects, which replacing and deleting a picture need.
--
-- UPDATE needs no change: trip_id and user_id are immutable (guard_immutable_keys), and role and re-activation have their own guards.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

REVOKE INSERT ON public.trip_participants FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "Avatar images are publicly readable" ON storage.objects;
DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
CREATE POLICY "Users can read their own avatar" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = auth.uid()::text);

DO $$
BEGIN
  IF has_any_column_privilege('anon', 'public.trip_participants', 'INSERT') OR has_any_column_privilege('authenticated', 'public.trip_participants', 'INSERT') THEN
    RAISE EXCEPTION 'contact hotfix: a client role can still insert into trip_participants';
  END IF;
END
$$;
