# storage.objects as LIVE has it (definitions only)

Read from the project's catalogue on 24 December 2026 (read only). No object names, no user ids, no rows but the avatars bucket's settings.
The local stand-in (`supabase/tests/lib/liveDb.mjs`) is held to the index, constraint and trigger lists below by `pglite/contact_hotfix.mjs`.
Refresh after a storage upgrade. **There is no plain unique index on `(bucket_id, name)`**: the two usable arbiters are partial, so
`ON CONFLICT (bucket_id, name)` without the index predicate fails with 42P10.

## Columns

| column | type | not null | default / generated |
|---|---|---|---|
| id | uuid | yes | `gen_random_uuid()` |
| bucket_id | text | no |  |
| name | text | no |  |
| owner | uuid | no |  |
| created_at | timestamp with time zone | no | `now()` |
| updated_at | timestamp with time zone | no | `now()` |
| last_accessed_at | timestamp with time zone | no | `now()` |
| metadata | jsonb | no |  |
| path_tokens | text[] | no | generated stored: `string_to_array(name, '/'::text)` |
| version | text | no |  |
| owner_id | text | no |  |
| user_metadata | jsonb | no |  |
| archived_at | timestamp with time zone | no |  |
| is_delete_marker | boolean | yes | `false` |
| is_versioned | boolean | yes | `false` |

## Indexes

```sql indexes
CREATE INDEX idx_objects_bucket_id_name ON storage.objects USING btree (bucket_id, name COLLATE "C")
CREATE INDEX idx_objects_bucket_id_name_lower ON storage.objects USING btree (bucket_id, lower(name) COLLATE "C")
CREATE UNIQUE INDEX idx_objects_current_version ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE (archived_at IS NULL)
CREATE INDEX idx_objects_delete_markers ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE is_delete_marker
CREATE UNIQUE INDEX idx_objects_null_version ON storage.objects USING btree (bucket_id, name COLLATE "C") WHERE (NOT is_versioned)
CREATE INDEX name_prefix_search ON storage.objects USING btree (name text_pattern_ops)
CREATE INDEX objects_archived_due_idx ON storage.objects USING btree (bucket_id, archived_at, name COLLATE "C") INCLUDE (id, version, is_delete_marker) WHERE (archived_at IS NOT NULL)
CREATE UNIQUE INDEX objects_archived_order_uq ON storage.objects USING btree (bucket_id, name COLLATE "C", archived_at) WHERE (archived_at IS NOT NULL)
CREATE UNIQUE INDEX objects_bucket_id_name_version_key ON storage.objects USING btree (bucket_id, name COLLATE "C", version) NULLS NOT DISTINCT
CREATE UNIQUE INDEX objects_pkey ON storage.objects USING btree (id)
```

## Constraints

```text constraints
objects_bucketId_fkey: FOREIGN KEY (bucket_id) REFERENCES storage.buckets(id)
objects_pkey: PRIMARY KEY (id)
```

## Triggers (names)

```text triggers
protect_objects_delete
update_objects_updated_at
```

## Row security and grants

| table | enabled | forced | owner | acl |
|---|---|---|---|---|
| storage.buckets | true | false | supabase_storage_admin | `{supabase_storage_admin=a*r*w*d*D*x*t*m*/supabase_storage_admin,anon=arwd/supabase_storage_admin,authenticated=arwd/supabase_storage_admin,service_role=arwdDxtm/supabase_storage_admin,postgres=a*r*w*d*D*x*t*m*/supabase_storage_admin}` |
| storage.objects | true | false | supabase_storage_admin | `{supabase_storage_admin=a*r*w*d*D*x*t*m*/supabase_storage_admin,anon=arwd/supabase_storage_admin,authenticated=arwd/supabase_storage_admin,service_role=arwdDxtm/supabase_storage_admin,postgres=a*r*w*d*D*x*t*m*/supabase_storage_admin}` |

## Policies (before 20261223147000)

storage.buckets has 0 policies.

```sql
CREATE POLICY "Authenticated users can upload receipts" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'receipts'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));
CREATE POLICY "Avatar images are publicly readable" ON storage.objects AS PERMISSIVE FOR SELECT TO public
  USING ((bucket_id = 'avatars'::text));
CREATE POLICY "Users can delete their own avatar" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can delete their own receipts" ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated
  USING (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text) AND (NOT _receipt_file_locked(name))));
CREATE POLICY "Users can read receipts for their trips" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'receipts'::text) AND (EXISTS ( SELECT 1
   FROM expenses e
  WHERE ((e.receipt_url = objects.name) AND is_trip_participant(e.trip_id, auth.uid()))))));
CREATE POLICY "Users can update their own avatar" ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated
  USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)))
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can upload receipts to their own folder" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'receipts'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can upload their own avatar" ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (auth.uid())::text)));
CREATE POLICY "Users can view their own receipts" ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated
  USING (((bucket_id = 'receipts'::text) AND ((auth.uid())::text = (storage.foldername(name))[1])));
CREATE POLICY "deleted_account_no_overwrite" ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (is_active_user());
CREATE POLICY "deleted_account_no_upload" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (is_active_user());
```

## Bucket `avatars`

```json
{
 "allowed_mime_types": [
  "image/jpeg",
  "image/png",
  "image/webp"
 ],
 "file_size_limit": 2097152,
 "public": true,
 "versioning_status": "DISABLED"
}
```

## Functions

SECURITY DEFINER functions in schema storage: protect_active_lifecycle_states, reconcile_lifecycle_state, wake_lifecycle_state (lifecycle only). The listing functions (`search`, `search_v2`, `list_objects_with_delimiter`) are SECURITY INVOKER, so row security applies to listing.
Newest storage migrations: restore-storage-rls, inline-path-helper-functions, s3-multipart-uploads-parts-index.

## How the storage server writes (supabase/storage, master as of v1.112.43)

Sources: `src/storage/uploader.ts` (`authorizeUpload`, `completeUpload`), `src/storage/database/pg.ts` (`testPermission`, `writeCurrentVersion`,
`deleteObjects`), `src/storage/object.ts`; docs: supabase.com/docs/guides/storage/uploads/standard-uploads (replacing needs INSERT, SELECT and UPDATE).

- **Upload with replace** (`upload(..., { upsert: true })`), unversioned bucket. Permission probe as the CALLER, inside a savepoint that is always rolled back
  (before the bytes are sent, and again before the write):
  `INSERT (name, bucket_id, owner, owner_id, metadata, version, is_delete_marker=false, is_versioned=true) ON CONFLICT (bucket_id, name COLLATE "C") WHERE archived_at IS NULL DO UPDATE SET <all but name, bucket_id and the two flags> RETURNING bucket_id, name, version`.
  Then the real write as the service role (no row security): the same statement with `is_versioned=false`, updating every column, `RETURNING *`.
- **Upload without replace**: the probe is a plain INSERT.
- **remove([...])**: rows locked by the service role; as the CALLER, rolled back:
  `DELETE WHERE bucket_id = $1 AND name COLLATE "C" = ANY($2) AND archived_at IS NULL RETURNING name`; then the real delete as the service role.
- The server sets `storage.allow_delete_query = true` on its sessions (the `protect_objects_delete` trigger refuses a delete otherwise).
- A public bucket's `/object/public/...` address does not pass through row security.
