-- PRE-FLIGHT for 20261221110000_time_zones.sql. READ-ONLY: paste into the Supabase SQL editor (or run with `supabase db query --remote=<ref> --read-only`); nothing is written.
-- Groups A to C say whether the migration can be applied; group D is a worksheet for deciding trip time zones by hand (the migration sets none).
-- Every group runs cleanly BEFORE the migration (that is its job): none of them reads trips.time_zone / users.time_zone, which exist only after the apply.

-- A. Nothing of this migration is there yet (all three must be 0 before the apply; after it, a and b must be 2 and c 3)
SELECT
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'time_zone' AND table_name IN ('trips', 'users')) AS a_time_zone_columns,
  (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'time_zone' AND table_name IN ('trips', 'users') AND data_type <> 'text') AS b_wrong_type,
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('set_my_time_zone', '_is_valid_time_zone', '_guard_time_zone')) AS c_functions;

-- B. The database knows time zones (must be well over 100) and the zones the app uses by default are in it (must be 4)
SELECT
  (SELECT count(*) FROM pg_catalog.pg_timezone_names) AS b_zone_names,
  (SELECT count(*) FROM pg_catalog.pg_timezone_names WHERE name IN ('Europe/London', 'Asia/Hong_Kong', 'Asia/Tokyo', 'America/Los_Angeles')) AS b_known_defaults;

-- C. Nothing else already hangs a trigger of this name on trips or users (must be 0 rows before the apply)
SELECT c.relname AS table_name, t.tgname
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
WHERE NOT t.tgisinternal AND t.tgname = 'trg_guard_time_zone' AND c.relnamespace = 'public'::regnamespace;

-- D. WORKSHEET (not a check): every trip, with the place it goes to, so a time zone can be chosen by hand for the ones that are not in London.
-- Until a trip has one, the app reads it as Europe/London. To set one afterwards (one trip, deliberately):
--   UPDATE public.trips SET time_zone = 'Asia/Tokyo' WHERE id = '<trip id>';     -- an unknown name is refused by the database
-- (After the apply, add t.time_zone to this list to see what each trip is set to.)
SELECT t.id, t.name, t.location, t.start_date, t.end_date, t.status
FROM public.trips t
ORDER BY t.start_date DESC NULLS LAST;
