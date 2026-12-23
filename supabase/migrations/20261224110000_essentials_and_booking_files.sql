SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Trip essentials (door code, Wi-Fi, a phone number) and files kept with a booking (fourth batch, P15).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   * Essentials: organisers keep up to 20 short facts on a trip. ONE RULE says who may read them AND who may open a booking file (review 115 section 3): active organisers, and active
--     people who are going ("confirmed"), or everybody active on a trip that does not ask "Are you coming?". Not the waitlist, not "not sure", not people who said no, not people who left
--     or were removed, not a site admin who is not on the trip, not a deleted account's left-over sign-in.
--     Who may WRITE essentials: active organisers, only through the two functions, never on an archived trip, at any time before or during it. The values are in this one table: nothing else copies them.
--   * Receipts: a new path on an expense must be the caller's own upload or one that trip already uses (review 117, S3).
--   * Booking files: bookings.document_url may hold a file path in the private "receipts" bucket, "<uploader>/bookings/<uuid>.<ext>". Opened under the one rule above; the uploader always
--     opens their own (own folder). The booking itself (name, day, reference) stays visible to everybody active on the trip. A booking can only be given a file from the caller's OWN folder that nothing else uses, and a receipt's read rule no longer reaches the
--     bookings folders, so neither can be pointed at somebody else's file. Replaced, removed and orphaned files go to storage_cleanup_queue.
--
-- OLD SCREENS: nothing to reload. They never write a file path into a booking (they only keep what is there, or type an http(s) link).
-- DEPENDS ON: 20261223110000 (archive guard, storage_cleanup_queue, delete_trip) and 20261223140000 (receipt file rules). NOT on the money lockdown: before or after it.
-- REPLACES: public.delete_trip(uuid,text,boolean), latest in 20261223110000, md5(prosrc) 7f34c61ac04d2b74a1ce4b5fb2b63e53;
--           public._receipt_file_locked(text), latest in 20261223140000, md5(prosrc) f29d369661ae891c85e71f7605465154; and the USING of one storage policy.
-- RE-RUNNABLE. ROLLBACK: supabase/rehearsal/20261224110000_essentials_and_booking_files_rollback.sql (the essentials are lost).

DO $$
DECLARE
  v_md5 text;
  v_first boolean := to_regclass('public.trip_essentials') IS NULL;
BEGIN
  IF to_regprocedure('public.attach_deleted_account_guards()') IS NULL THEN
    RAISE EXCEPTION 'essentials: apply 20261223120000 (data rights) first';
  END IF;
  IF to_regclass('public.storage_cleanup_queue') IS NULL OR to_regprocedure('public.guard_archived_trip()') IS NULL THEN
    RAISE EXCEPTION 'essentials: apply 20261223110000 (trip lifecycle) first';
  END IF;
  IF to_regprocedure('public._receipt_file_locked(text)') IS NULL OR to_regprocedure('public.delete_trip(uuid,text,boolean)') IS NULL THEN
    RAISE EXCEPTION 'essentials: apply 20261223140000 (removed-member policies) first';
  END IF;
  IF to_regprocedure('public.is_active_user()') IS NULL THEN
    RAISE EXCEPTION 'essentials: is_active_user() is missing; apply 20261223120000 first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'bookings' AND column_name = 'document_url') THEN
    RAISE EXCEPTION 'essentials: bookings.document_url is not here';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets b WHERE b.id = 'receipts' AND b.public IS FALSE AND b.file_size_limit <= 3145728 AND b.allowed_mime_types IS NOT NULL
                   AND b.allowed_mime_types <@ ARRAY['image/jpeg', 'image/png', 'image/jpg', 'image/heic', 'image/heif', 'application/pdf']::text[]) THEN
    RAISE EXCEPTION 'essentials: the receipts bucket is not the private, size- and type-limited one this migration relies on';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users can read receipts for their trips') THEN
    RAISE EXCEPTION 'essentials: the receipt read policy is not here';
  END IF;
  -- first run only: the two bodies this replaces must be the ones it was written against
  IF v_first THEN
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public.delete_trip(uuid,text,boolean)'::regprocedure;
    IF v_md5 <> '7f34c61ac04d2b74a1ce4b5fb2b63e53' THEN
      RAISE EXCEPTION 'essentials: delete_trip is not the version of 20261223110000 (md5 %)', v_md5;
    END IF;
    SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = 'public._receipt_file_locked(text)'::regprocedure;
    IF v_md5 <> 'f29d369661ae891c85e71f7605465154' THEN
      RAISE EXCEPTION 'essentials: _receipt_file_locked is not the version of 20261223140000 (md5 %)', v_md5;
    END IF;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Essentials
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_essentials (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id    uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  kind       text        NOT NULL CHECK (kind IN ('wifi', 'door', 'contact', 'other')),
  label      text        NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
  value      text        NOT NULL CHECK (char_length(value) BETWEEN 1 AND 300),
  sort       integer     NOT NULL DEFAULT 0,
  created_by uuid        REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_essentials_trip_idx ON public.trip_essentials (trip_id);
COMMENT ON TABLE public.trip_essentials IS 'Door code, Wi-Fi and the like. Sensitive: read only by people on the trip who are going (and organisers). Never copy a value into activity, notifications, mail, calendar feeds or the assistant.';

-- THE rule for a trip's private things (codes and booking files). The signed-in person only (no user argument: nobody can ask about somebody else).
CREATE OR REPLACE FUNCTION public._can_read_trip_private(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user() AND EXISTS (
    SELECT 1 FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id
    WHERE tp.trip_id = p_trip_id AND tp.user_id = auth.uid() AND tp.active IS TRUE
      AND (tp.role::text = 'organizer' OR t.confirmation_enabled IS NOT TRUE OR tp.confirmation_status::text = 'confirmed'))
$$;
REVOKE ALL ON FUNCTION public._can_read_trip_private(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_read_trip_private(uuid) TO authenticated, service_role;

ALTER TABLE public.trip_essentials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_essentials FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.trip_essentials TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_essentials TO service_role;
DROP POLICY IF EXISTS "People who are going read the essentials" ON public.trip_essentials;
CREATE POLICY "People who are going read the essentials" ON public.trip_essentials FOR SELECT TO authenticated
  USING (public._can_read_trip_private(trip_id));

DROP TRIGGER IF EXISTS aa_guard_archived_trip ON public.trip_essentials;
CREATE TRIGGER aa_guard_archived_trip BEFORE INSERT OR UPDATE OR DELETE ON public.trip_essentials FOR EACH ROW EXECUTE FUNCTION public.guard_archived_trip();
-- a deleted account's left-over sign-in writes nothing here either (every table carries this guard)
SELECT public.attach_deleted_account_guards();

-- null = this person may not see them (the app draws nothing); otherwise the list, possibly empty
CREATE OR REPLACE FUNCTION public.get_trip_essentials(p_trip_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public._can_read_trip_private(p_trip_id) THEN
    RETURN NULL;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'label', e.label, 'value', e.value) ORDER BY e.sort, e.label, e.id)
                     FROM public.trip_essentials e WHERE e.trip_id = p_trip_id), '[]'::jsonb);
END
$$;

-- p_item: {id? (change that one), kind, label, value, sort?}; without id, a new one with id p_client_id. No message here ever carries a value: everything is checked before the table is touched,
-- so the database's own constraint messages (which quote the row) are never raised.
CREATE OR REPLACE FUNCTION public.save_trip_essential(p_trip_id uuid, p_item jsonb, p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id uuid;
  v_edit boolean;
  v_label text;
  v_value text;
  v_kind text;
  v_sort integer;
  v_at uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  -- a deleted account's left-over sign-in (review 115, ruling a)
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NOT coalesce(public.is_trip_organizer(p_trip_id, v_uid), false) THEN
    RAISE EXCEPTION 'Only an organiser can change these.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' OR p_client_id IS NULL
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_item) k WHERE k NOT IN ('id', 'kind', 'label', 'value', 'sort'))
     OR jsonb_typeof(p_item -> 'kind') IS DISTINCT FROM 'string' OR jsonb_typeof(p_item -> 'label') IS DISTINCT FROM 'string' OR jsonb_typeof(p_item -> 'value') IS DISTINCT FROM 'string'
     OR (p_item ? 'id' AND coalesce(p_item ->> 'id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR (p_item ? 'sort' AND coalesce(p_item ->> 'sort', '') !~ '^-?[0-9]{1,6}$') THEN
    RAISE EXCEPTION 'That could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_essential';
  END IF;
  v_kind := p_item ->> 'kind';
  v_label := btrim(p_item ->> 'label', E' \t\r\n');
  v_value := btrim(p_item ->> 'value', E' \t\r\n');
  IF v_kind NOT IN ('wifi', 'door', 'contact', 'other') THEN
    RAISE EXCEPTION 'That could not be read. Reload the page and try again.' USING ERRCODE = '22023', HINT = 'bad_essential';
  END IF;
  IF char_length(v_label) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'Give it a name of 60 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_essential';
  END IF;
  IF char_length(v_value) NOT BETWEEN 1 AND 300 THEN
    RAISE EXCEPTION 'Write the code or number, in 300 characters or fewer.' USING ERRCODE = '22023', HINT = 'bad_essential';
  END IF;
  -- one at a time per trip, so the limit of 20 holds
  PERFORM 1 FROM public.trips t WHERE t.id = p_trip_id FOR NO KEY UPDATE;

  v_edit := p_item ? 'id';
  v_id := CASE WHEN v_edit THEN (p_item ->> 'id')::uuid ELSE p_client_id END;
  SELECT e.trip_id INTO v_at FROM public.trip_essentials e WHERE e.id = v_id FOR UPDATE;
  IF FOUND THEN
    IF v_at <> p_trip_id THEN
      RAISE EXCEPTION 'That is not on this trip. Reload the page and try again.' USING ERRCODE = 'P0001', HINT = 'gone';
    END IF;
    UPDATE public.trip_essentials e SET kind = v_kind, label = v_label, value = v_value, sort = coalesce((p_item ->> 'sort')::integer, e.sort), updated_at = now() WHERE e.id = v_id;
    RETURN jsonb_build_object('id', v_id, 'created', false, 'replayed', NOT v_edit);
  END IF;
  IF v_edit THEN
    RAISE EXCEPTION 'Somebody removed that one while you were changing it. Add it again if it is still needed.' USING ERRCODE = 'P0001', HINT = 'gone';
  END IF;
  IF (SELECT count(*) FROM public.trip_essentials e WHERE e.trip_id = p_trip_id) >= 20 THEN
    RAISE EXCEPTION 'A trip can have 20 of these. Remove one first.' USING ERRCODE = 'P0001', HINT = 'too_many';
  END IF;
  v_sort := coalesce((p_item ->> 'sort')::integer, (SELECT coalesce(max(e.sort), 0) + 1 FROM public.trip_essentials e WHERE e.trip_id = p_trip_id));
  INSERT INTO public.trip_essentials (id, trip_id, kind, label, value, sort, created_by) VALUES (v_id, p_trip_id, v_kind, v_label, v_value, v_sort, v_uid)
  ON CONFLICT (id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That could not be added. Reload the page and try again.' USING ERRCODE = 'P0001', HINT = 'exists';
  END IF;
  RETURN jsonb_build_object('id', v_id, 'created', true, 'replayed', false);
END
$$;

CREATE OR REPLACE FUNCTION public.delete_trip_essential(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  -- a deleted account's left-over sign-in (review 115, ruling a)
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  SELECT e.trip_id INTO v_trip FROM public.trip_essentials e WHERE e.id = p_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('deleted', false);   -- already gone
  END IF;
  IF NOT coalesce(public.is_trip_organizer(v_trip, v_uid), false) THEN
    RAISE EXCEPTION 'Only an organiser can change these.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
  DELETE FROM public.trip_essentials e WHERE e.id = p_id;
  RETURN jsonb_build_object('deleted', true);
END
$$;
REVOKE ALL ON FUNCTION public.get_trip_essentials(uuid), public.save_trip_essential(uuid, jsonb, uuid), public.delete_trip_essential(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_essentials(uuid), public.save_trip_essential(uuid, jsonb, uuid), public.delete_trip_essential(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Booking files
-- ---------------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS bookings_document_url_idx ON public.bookings (document_url) WHERE document_url IS NOT NULL;

CREATE OR REPLACE FUNCTION public._is_booking_file(p_path text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(p_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/bookings/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|heic|heif|pdf)$', false)
$$;
REVOKE ALL ON FUNCTION public._is_booking_file(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._is_booking_file(text) TO authenticated, service_role;

-- A booking's document becomes anything but an http(s) link only when it is a file the CALLER uploaded for a booking, which exists and which nothing else uses. Without this, pointing
-- one's own booking at another trip's file would let one read it. System writes (no signed-in person) are not the attack and pass.
CREATE OR REPLACE FUNCTION public.guard_booking_file()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_path text := NEW.document_url;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.document_url IS NOT DISTINCT FROM OLD.document_url THEN
    RETURN NEW;
  END IF;
  IF v_path IS NULL OR btrim(v_path) = '' OR v_path ~* '^\s*https?:' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- two saves naming the same file wait for each other
  PERFORM pg_advisory_xact_lock(hashtextextended('booking_file:' || v_path, 0));
  IF NOT public._is_booking_file(v_path)
     OR split_part(v_path, '/', 1) <> v_uid::text
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'receipts' AND o.name = v_path)
     OR EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = v_path)
     OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = v_path AND b.id <> NEW.id) THEN
    RAISE EXCEPTION 'That file can''t be attached. Add it again.' USING ERRCODE = 'P0001', HINT = 'bad_file';
  END IF;
  DELETE FROM public.storage_cleanup_queue q WHERE q.bucket = 'receipts' AND q.path = v_path AND q.done_at IS NULL;   -- taken off and put back
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_booking_file() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trigger_guard_booking_file ON public.bookings;
CREATE TRIGGER trigger_guard_booking_file BEFORE INSERT OR UPDATE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.guard_booking_file();

-- A RECEIPT PATH IS NOT A KEY (review 117, S3; the hole is older than this batch). Whoever can name a file on an expense of their own trip can open it. So a NEW path on an expense must be
-- the caller's own upload (their folder), or one this trip's expenses already use (or used). Booking folders never. http(s) links and system writes pass.
CREATE OR REPLACE FUNCTION public.guard_expense_receipt_file()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_path text := NEW.receipt_url;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.receipt_url IS NOT DISTINCT FROM OLD.receipt_url AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id THEN
      RETURN NEW;
    END IF;
  END IF;
  IF v_path IS NULL OR btrim(v_path) = '' OR v_path ~* '^https?:' OR v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF strpos(v_path, '..') = 0 AND v_path !~ '/bookings/' THEN
    IF split_part(v_path, '/', 1) = v_uid::text AND split_part(v_path, '/', 2) <> '' THEN
      RETURN NEW;
    END IF;
    IF EXISTS (SELECT 1 FROM public.expenses e WHERE e.trip_id = NEW.trip_id AND e.receipt_url = v_path)
       OR EXISTS (SELECT 1 FROM public.expense_history h WHERE h.trip_id = NEW.trip_id AND (h.before ->> 'receipt_url' = v_path OR h.after ->> 'receipt_url' = v_path)) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'That file can''t be attached. Add it again.' USING ERRCODE = 'P0001', HINT = 'bad_file';
END
$$;
REVOKE ALL ON FUNCTION public.guard_expense_receipt_file() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trigger_guard_expense_receipt_file ON public.expenses;
CREATE TRIGGER trigger_guard_expense_receipt_file BEFORE INSERT OR UPDATE OF receipt_url, trip_id ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.guard_expense_receipt_file();

-- replaced, removed, booking deleted, trip deleted (the cascade comes here too): the file is queued for removal
CREATE OR REPLACE FUNCTION public.queue_booking_file()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.document_url IS NOT DISTINCT FROM OLD.document_url THEN
      RETURN NULL;
    END IF;
  END IF;
  IF public._is_booking_file(OLD.document_url) AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = OLD.document_url) THEN
    INSERT INTO public.storage_cleanup_queue (bucket, path, reason, source_trip)
    VALUES ('receipts', OLD.document_url, CASE WHEN TG_OP = 'DELETE' THEN 'booking_deleted' ELSE 'booking_file_replaced' END, OLD.trip_id)
    ON CONFLICT (bucket, path) DO UPDATE SET done_at = NULL, attempts = 0;
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.queue_booking_file() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trigger_queue_booking_file ON public.bookings;
CREATE TRIGGER trigger_queue_booking_file AFTER UPDATE OR DELETE ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.queue_booking_file();

-- a file uploaded for a booking that was never saved: queued after a day
CREATE OR REPLACE FUNCTION public.queue_orphaned_booking_files()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_n integer;
BEGIN
  INSERT INTO public.storage_cleanup_queue (bucket, path, reason)
  SELECT 'receipts', o.name, 'booking_file_never_saved'
  FROM storage.objects o
  WHERE o.bucket_id = 'receipts' AND public._is_booking_file(o.name) AND o.created_at < now() - interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = o.name)
    AND NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = o.name)
  -- one that was looked at and kept (something named it then) is queued again once nothing does
  ON CONFLICT (bucket, path) DO UPDATE SET done_at = NULL, attempts = 0, reason = excluded.reason WHERE public.storage_cleanup_queue.done_at IS NOT NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;
REVOKE ALL ON FUNCTION public.queue_orphaned_booking_files() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_orphaned_booking_files() TO service_role;
DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('queue-orphan-booking-files', '30 3 * * *', 'SELECT public.queue_orphaned_booking_files();');
  ELSE
    RAISE NOTICE 'essentials: pg_cron is not installed here, the orphaned-file job was not scheduled';
  END IF;
END
$$;

-- ---- who may read and delete the stored files
-- A receipt is read through an expense, a booking file through a booking, and neither rule reaches the other's folder.
ALTER POLICY "Users can read receipts for their trips" ON storage.objects
  USING (bucket_id = 'receipts' AND (
       ((storage.foldername(name))[2] IS DISTINCT FROM 'bookings'
         AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = objects.name AND public.is_trip_participant(e.trip_id, auth.uid())))
    OR ((storage.foldername(name))[2] = 'bookings'
         AND EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = objects.name AND public._can_read_trip_private(b.trip_id)))));

-- a deleted account's left-over sign-in reads and removes nothing in this bucket, its own folder included (RESTRICTIVE: on top of every other rule)
DROP POLICY IF EXISTS deleted_account_no_receipt_read ON storage.objects;
CREATE POLICY deleted_account_no_receipt_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated USING (bucket_id <> 'receipts' OR (SELECT public.is_active_user()));
DROP POLICY IF EXISTS deleted_account_no_receipt_delete ON storage.objects;
CREATE POLICY deleted_account_no_receipt_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated USING (bucket_id <> 'receipts' OR (SELECT public.is_active_user()));

CREATE OR REPLACE FUNCTION public._receipt_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = p_name AND NOT public.is_trip_participant(e.trip_id, auth.uid()))
      OR EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = p_name AND NOT public.is_trip_participant(b.trip_id, auth.uid()))
$$;
REVOKE ALL ON FUNCTION public._receipt_file_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._receipt_file_locked(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. delete_trip: the body of 20261223110000, also listing the trip's booking files
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_trip(p_trip_id uuid, p_confirm_name text, p_test_override boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rule jsonb;
  v_name text;
  v_files integer := 0;
  v_prev text := coalesce(current_setting('app.trip_lifecycle', true), '');
  r record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  -- FOR UPDATE: nobody can add an expense, a payment or a person while this decides (their foreign key needs the trip row)
  SELECT t.name INTO v_name FROM public.trips t WHERE t.id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That trip no longer exists.' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  v_rule := public._trip_delete_rule(p_trip_id, v_uid);
  IF v_rule ->> 'reason' = 'not_allowed' THEN
    RAISE EXCEPTION 'Only the person who made this trip, while they organise it, or a site admin can delete it.' USING ERRCODE = '42501', HINT = 'not_allowed';
  END IF;
  IF NOT (v_rule ->> 'can_delete')::boolean AND NOT (coalesce(p_test_override, false) AND (v_rule ->> 'override_available')::boolean) THEN
    RAISE EXCEPTION '%', CASE v_rule ->> 'reason'
        WHEN 'carried_balance' THEN 'A balance from this trip has been carried into another trip. Archive it instead.'
        ELSE 'This trip has money recorded on it and other people have been on it. Archive it instead.'
      END USING ERRCODE = 'P0001', HINT = 'archive_instead';
  END IF;
  IF lower(btrim(coalesce(p_confirm_name, ''))) <> lower(btrim(coalesce(v_name, ''))) THEN
    RAISE EXCEPTION 'That is not the trip''s name.' USING ERRCODE = 'P0001', HINT = 'wrong_name';
  END IF;

  -- receipt and booking files used by this trip (now or before an edit) and by no other trip (neither its expenses nor its bookings)
  INSERT INTO public.storage_cleanup_queue (bucket, path, reason, source_trip)
  SELECT 'receipts', f.path, 'trip_deleted', p_trip_id
  FROM (
    SELECT e.receipt_url AS path FROM public.expenses e WHERE e.trip_id = p_trip_id
    UNION SELECT h.before ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
    UNION SELECT h.after ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
    UNION SELECT b.document_url FROM public.bookings b WHERE b.trip_id = p_trip_id AND public._is_booking_file(b.document_url)
  ) f
  WHERE f.path IS NOT NULL AND btrim(f.path) <> '' AND f.path !~* '^https?:'
    AND NOT EXISTS (SELECT 1 FROM public.expenses o WHERE o.receipt_url = f.path AND o.trip_id <> p_trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.document_url = f.path AND b.trip_id <> p_trip_id)
    AND NOT EXISTS (SELECT 1 FROM public.expense_history oh WHERE oh.trip_id <> p_trip_id AND (oh.before ->> 'receipt_url' = f.path OR oh.after ->> 'receipt_url' = f.path))
  ON CONFLICT (bucket, path) DO UPDATE SET done_at = NULL, attempts = 0;
  GET DIAGNOSTICS v_files = ROW_COUNT;

  PERFORM set_config('app.trip_lifecycle', '1', true);
  DELETE FROM public.trips WHERE id = p_trip_id;   -- the foreign keys take the rest with it
  -- any table with a trip_id but no foreign key to trips (history, redemptions, whatever comes later) is cleared too
  FOR r IN
    SELECT c.relname FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'trip_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND a.atttypid = 'uuid'::regtype
      AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.confrelid = 'public.trips'::regclass)
  LOOP
    EXECUTE format('DELETE FROM public.%I WHERE trip_id = $1', r.relname) USING p_trip_id;
  END LOOP;
  PERFORM set_config('app.trip_lifecycle', v_prev, true);
  RETURN jsonb_build_object('deleted', true, 'files_to_remove', v_files);
END
$$;
REVOKE ALL ON FUNCTION public.delete_trip(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_trip(uuid, text, boolean) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
