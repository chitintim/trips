-- Read-only. Run before applying 20261223130000_payment_handles.sql. Expected: users_payment_details = jsonb, table_free = true, functions_free = true, trigger_free = true.
-- Counts only; never prints anyone's details.
SELECT
  (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'payment_details') AS users_payment_details,
  (SELECT count(*) FROM public.users WHERE payment_details IS NOT NULL) AS people_with_free_text,
  to_regclass('public.payment_handles') IS NULL AS table_free,
  NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('payment_handles_valid', 'set_payment_handles', 'shares_active_trip_with', 'note_payment_details_change')) AS functions_free,
  NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.users'::regclass AND tgname = 'trigger_note_payment_details_change') AS trigger_free;
