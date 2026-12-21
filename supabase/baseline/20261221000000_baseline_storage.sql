-- =====================================================================================================================
-- REFERENCE ONLY. NEVER APPLY THIS FILE TO ANY DATABASE.
-- Storage buckets and the policies on storage.objects.
-- Status of this file: DUMPED (buckets from storage.buckets, policies from pg_policies). Object counts and the objects themselves are not included.
-- Captured from the live project on 2026-12-21 (read-only catalogue queries). Regenerate with: node supabase/baseline/build-baseline.mjs <rows-dir>
-- It is a description of what is live, so a person or a script can read it. The migrations in supabase/migrations/ stay the only things that are applied.
-- No data, no secrets, no emails, no user or trip ids are in here.
-- =====================================================================================================================

-- Buckets (file_size_limit in bytes):
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('receipts', 'receipts', false, 3145728, ARRAY['image/jpeg', 'image/png', 'image/jpg', 'image/heic', 'image/heif', 'application/pdf']::text[]) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('avatars', 'avatars', true, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]) ON CONFLICT (id) DO NOTHING;

-- 9 policies on storage.objects:

CREATE POLICY "Authenticated users can upload receipts" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'receipts'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));

CREATE POLICY "Avatar images are publicly readable" ON storage.objects AS PERMISSIVE FOR SELECT TO PUBLIC
  USING ((bucket_id = 'avatars'::text));

CREATE POLICY "Users can delete their own avatar" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

CREATE POLICY "Users can delete their own receipts" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

CREATE POLICY "Users can read receipts for their trips" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'receipts'::text) AND (EXISTS ( SELECT 1
   FROM (expenses e
     JOIN trip_participants tp ON ((tp.trip_id = e.trip_id)))
  WHERE ((e.receipt_url = objects.name) AND (tp.user_id = auth.uid()))))));

CREATE POLICY "Users can update their own avatar" ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)))
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

CREATE POLICY "Users can upload receipts to their own folder" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

CREATE POLICY "Users can upload their own avatar" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));

CREATE POLICY "Users can view their own receipts" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'receipts'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));
