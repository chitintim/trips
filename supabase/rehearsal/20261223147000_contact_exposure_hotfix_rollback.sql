-- ROLLBACK of 20261223147000_contact_exposure_hotfix.sql. It REOPENS THE HOLE (anybody can put anybody on their own trip and read their email and
-- payment details; anybody can list the avatar folders). Use only if the hotfix broke something that cannot be fixed forward. Re-runnable.
-- Afterwards delete the row 20261223147000 from supabase_migrations.schema_migrations.
BEGIN;
SET LOCAL lock_timeout = '5s';
GRANT INSERT ON public.trip_participants TO anon, authenticated;
DROP POLICY IF EXISTS "Users can read their own avatar" ON storage.objects;
DROP POLICY IF EXISTS "Avatar images are publicly readable" ON storage.objects;
CREATE POLICY "Avatar images are publicly readable" ON storage.objects FOR SELECT TO public USING (bucket_id = 'avatars');
COMMIT;
