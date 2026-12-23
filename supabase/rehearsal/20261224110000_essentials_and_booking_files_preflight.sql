-- Read-only. Run before applying 20261224110000_essentials_and_booking_files.sql (after the 20261223 batch up to ...150000). Expected: every boolean true.
-- Counts only; prints no file name, code or person.
SELECT
  to_regclass('public.trip_essentials') IS NULL AS table_free,
  to_regclass('public.storage_cleanup_queue') IS NOT NULL AND to_regprocedure('public.guard_archived_trip()') IS NOT NULL AS lifecycle_applied,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.delete_trip(uuid,text,boolean)')) = '7f34c61ac04d2b74a1ce4b5fb2b63e53' AS delete_trip_as_expected,
  (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public._receipt_file_locked(text)')) = 'f29d369661ae891c85e71f7605465154' AS file_lock_as_expected,
  (SELECT public IS FALSE AND file_size_limit <= 3145728 FROM storage.buckets WHERE id = 'receipts') AS bucket_private_and_limited,
  to_regnamespace('cron') IS NOT NULL AS cron_present,
  (SELECT count(*) FROM public.bookings WHERE document_url IS NOT NULL AND document_url !~* '^\s*https?:' AND btrim(document_url) <> '') AS bookings_with_other_text,
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'receipts' AND split_part(name, '/', 2) = 'bookings') AS files_already_in_booking_folders,
  -- information: receipt files named by expenses of more than one trip (a path planted before this guard would show here; look at any that is not zero)
  (SELECT count(*) FROM (SELECT receipt_url FROM public.expenses WHERE receipt_url IS NOT NULL AND receipt_url !~* '^https?:' AND btrim(receipt_url) <> '' GROUP BY receipt_url HAVING count(DISTINCT trip_id) > 1) x) AS receipts_named_by_more_than_one_trip;
