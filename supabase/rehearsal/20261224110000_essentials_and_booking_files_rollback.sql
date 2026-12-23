-- Undoes 20261224110000_essentials_and_booking_files.sql. THE ESSENTIALS ARE LOST (export trip_essentials first if any exist).
-- Files already attached to bookings stay in storage and bookings.document_url keeps their paths, but nobody but the uploader can open them until the migration is applied again.
-- The front end needs no change: with the functions gone it draws nothing about either.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS trigger_guard_expense_receipt_file ON public.expenses;
DROP FUNCTION IF EXISTS public.guard_expense_receipt_file();
DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'queue-orphan-booking-files') THEN
    PERFORM cron.unschedule('queue-orphan-booking-files');
  END IF;
END
$$;
DROP TRIGGER IF EXISTS trigger_guard_booking_file ON public.bookings;
DROP TRIGGER IF EXISTS trigger_queue_booking_file ON public.bookings;
DROP FUNCTION IF EXISTS public.guard_booking_file();
DROP FUNCTION IF EXISTS public.queue_booking_file();
DROP FUNCTION IF EXISTS public.queue_orphaned_booking_files();
DROP POLICY IF EXISTS deleted_account_no_receipt_read ON storage.objects;
DROP POLICY IF EXISTS deleted_account_no_receipt_delete ON storage.objects;
ALTER POLICY "Users can read receipts for their trips" ON storage.objects
  USING (bucket_id = 'receipts' AND EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = objects.name AND public.is_trip_participant(e.trip_id, auth.uid())));
CREATE OR REPLACE FUNCTION public._receipt_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.expenses e WHERE e.receipt_url = p_name AND NOT public.is_trip_participant(e.trip_id, auth.uid()))
$$;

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

  -- receipt files used by this trip (now or before an edit) and by no other trip (neither its expenses nor its bookings)
  INSERT INTO public.storage_cleanup_queue (bucket, path, reason, source_trip)
  SELECT 'receipts', f.path, 'trip_deleted', p_trip_id
  FROM (
    SELECT e.receipt_url AS path FROM public.expenses e WHERE e.trip_id = p_trip_id
    UNION SELECT h.before ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
    UNION SELECT h.after ->> 'receipt_url' FROM public.expense_history h WHERE h.trip_id = p_trip_id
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
DROP FUNCTION IF EXISTS public._is_booking_file(text);
DROP INDEX IF EXISTS public.bookings_document_url_idx;
DROP FUNCTION IF EXISTS public.get_trip_essentials(uuid);
DROP FUNCTION IF EXISTS public.save_trip_essential(uuid, jsonb, uuid);
DROP FUNCTION IF EXISTS public.delete_trip_essential(uuid);
DROP TABLE IF EXISTS public.trip_essentials;
DROP FUNCTION IF EXISTS public._can_read_trip_private(uuid);
NOTIFY pgrst, 'reload schema';
COMMIT;
