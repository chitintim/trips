SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- Time zones, foundation: one nullable `time_zone` column on trips and on users, plus set_my_time_zone(). Part of the time model written up in docs/TIME.md.
--
-- WHY: the app stored dates and moments but never said WHICH clock they belong to. A trip's start date, its plan times and its "reply by" are on the clock of the place
-- the trip goes to; a person's own device may be somewhere else. With a zone on the trip, "today", "overdue" and "reply by closed" give the same answer to everyone.
--
--   trips.time_zone  text NULL   IANA name of the trip's clock ("Asia/Tokyo"). NULL = not set: every reader falls back to Europe/London, which is exactly how the app has behaved so far,
--                                so applying this migration changes nothing for any existing trip. The trip wizard (W2-E) and organisers set it later.
--   users.time_zone  text NULL   The device zone of the person, reported by the app (set_my_time_zone). Used to write email times on the recipient's own clock. NULL = unknown.
--   public.set_my_time_zone(p_tz text) RETURNS text   the caller sets their OWN zone. NULL or '' clears it. An unknown name is refused (22023, hint bad_time_zone). Setting the
--                                value it already has writes NOTHING (the users table is on realtime: a write per app start would refresh every open trip screen).
--   public._is_valid_time_zone(p_tz text) RETURNS boolean   true when p_tz is a zone name this database knows (Area/Location form or UTC; the posix/ and right/ aliases are refused).
--   public._guard_time_zone() trigger on trips and users  refuses an unknown zone name written DIRECTLY (organisers update trips and people update their own profile row
--                                through the table, so the RPC alone would not be a guard). Fires only when time_zone is set to a value it did not have.
--
-- NO BACKFILL, ON PURPOSE: a zone can only be guessed from the free-text trip location, and a wrong guess is worse than the London default, which is what every trip uses today.
-- supabase/rehearsal/20261221110000_time_zones_preflight.sql lists the trips so that zones can be set by hand, a trip at a time, when someone decides to.
--
-- BACKWARD COMPATIBLE: two new nullable columns (an old client's select * just returns two more fields; no old write names them); nothing existing is replaced.
-- RE-RUNNABLE: IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS, idempotent REVOKE / GRANT.
-- ROLLBACK (nothing else depends on these, until the front end that reads them ships):
--   DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.trips; DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.users;
--   DROP FUNCTION IF EXISTS public.set_my_time_zone(text); DROP FUNCTION IF EXISTS public._guard_time_zone(); DROP FUNCTION IF EXISTS public._is_valid_time_zone(text);
--   ALTER TABLE public.trips DROP COLUMN IF EXISTS time_zone; ALTER TABLE public.users DROP COLUMN IF EXISTS time_zone;

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_n integer;
  v_type text;
BEGIN
  IF to_regclass('public.trips') IS NULL OR to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION 'time zones migration: trips / users are missing; this is not the expected database';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id' AND data_type = 'uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'id' AND data_type = 'uuid') THEN
    RAISE EXCEPTION 'time zones migration: trips.id / users.id must be uuid';
  END IF;
  FOR v_type IN SELECT t || '.time_zone is ' || data_type FROM (VALUES ('trips'), ('users')) AS x(t)
    JOIN information_schema.columns c ON c.table_schema = 'public' AND c.table_name = x.t AND c.column_name = 'time_zone' AND c.data_type <> 'text'
  LOOP
    RAISE EXCEPTION 'time zones migration: a time_zone column already exists with another type (%); inspect it before applying', v_type;
  END LOOP;
  SELECT count(*) INTO v_n FROM pg_catalog.pg_timezone_names;
  IF v_n < 100 THEN
    RAISE EXCEPTION 'time zones migration: pg_timezone_names has only % rows; the database has no time zone data, so zones cannot be validated', v_n;
  END IF;
  IF to_regprocedure('public.set_my_time_zone(text)') IS NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'set_my_time_zone') THEN
    RAISE EXCEPTION 'time zones migration: set_my_time_zone already exists with a different signature; inspect it before applying';
  END IF;
  IF to_regprocedure('public._is_valid_time_zone(text)') IS NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = '_is_valid_time_zone') THEN
    RAISE EXCEPTION 'time zones migration: _is_valid_time_zone already exists with a different signature; inspect it before applying';
  END IF;
  IF to_regprocedure('public._guard_time_zone()') IS NULL AND EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = '_guard_time_zone') THEN
    RAISE EXCEPTION 'time zones migration: _guard_time_zone already exists with a different signature; inspect it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The two columns (nullable, no default: a metadata-only change, no rewrite)
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS time_zone text;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS time_zone text;

COMMENT ON COLUMN public.trips.time_zone IS 'IANA time zone of the trip''s own clock (e.g. Asia/Tokyo). Plan times, deadlines and "today" for the trip are read on this clock. NULL = not set: readers use Europe/London.';
COMMENT ON COLUMN public.users.time_zone IS 'IANA time zone of the person''s device, reported by the app through set_my_time_zone(). Used to write email times on their own clock. NULL = unknown.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The validator
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._is_valid_time_zone(p_tz text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT p_tz IS NOT NULL
     AND length(p_tz) <= 64
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names n
                  WHERE n.name = p_tz
                    AND n.name !~ '^(posix|right)/'
                    AND (n.name = 'UTC' OR position('/' in n.name) > 0))
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The guard for direct writes (trips: organisers update through the table; users: a person updates their own profile row through the table)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._guard_time_zone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.time_zone IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.time_zone IS NOT DISTINCT FROM OLD.time_zone THEN
    RETURN NEW;
  END IF;
  IF NOT public._is_valid_time_zone(NEW.time_zone) THEN
    RAISE EXCEPTION 'That time zone is not one we know. Pick it from the list (for example Europe/London or Asia/Tokyo).' USING ERRCODE = '22023', HINT = 'bad_time_zone';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.trips;
CREATE TRIGGER trg_guard_time_zone BEFORE INSERT OR UPDATE OF time_zone ON public.trips FOR EACH ROW EXECUTE FUNCTION public._guard_time_zone();
DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.users;
CREATE TRIGGER trg_guard_time_zone BEFORE INSERT OR UPDATE OF time_zone ON public.users FOR EACH ROW EXECUTE FUNCTION public._guard_time_zone();

-- ---------------------------------------------------------------------------------------------------------------------
-- set_my_time_zone: the app reports the device zone once per start; only the caller's own row is touched
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_my_time_zone(p_tz text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_tz text := nullif(btrim(p_tz), '');
  v_old text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You need to be signed in.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF v_tz IS NOT NULL AND NOT public._is_valid_time_zone(v_tz) THEN
    RAISE EXCEPTION 'That time zone is not one we know. Pick it from the list (for example Europe/London or Asia/Tokyo).' USING ERRCODE = '22023', HINT = 'bad_time_zone';
  END IF;
  SELECT u.time_zone INTO v_old FROM public.users u WHERE u.id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Your profile could not be found.' USING ERRCODE = '42501', HINT = 'no_profile';
  END IF;
  IF v_old IS DISTINCT FROM v_tz THEN
    UPDATE public.users u SET time_zone = v_tz WHERE u.id = v_uid;
  END IF;
  RETURN v_tz;
END
$$;

COMMENT ON FUNCTION public.set_my_time_zone(text) IS 'The caller sets their own device time zone (IANA name; NULL or empty clears it). Unknown names are refused with hint bad_time_zone. Writes nothing when the value is unchanged.';
COMMENT ON FUNCTION public._is_valid_time_zone(text) IS 'True when the text is a time zone name this database knows (Area/Location or UTC). Internal helper.';
COMMENT ON FUNCTION public._guard_time_zone() IS 'Trigger on trips and users: refuses an unknown time_zone value written directly to the table.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.set_my_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_time_zone(text) TO authenticated, service_role;
-- the validator is called by the trigger as whoever writes the row, so those roles need it; nobody else
REVOKE ALL ON FUNCTION public._is_valid_time_zone(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._is_valid_time_zone(text) TO authenticated, service_role;
-- a trigger function is never called directly
REVOKE ALL ON FUNCTION public._guard_time_zone() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._guard_time_zone() TO service_role;

NOTIFY pgrst, 'reload schema';
