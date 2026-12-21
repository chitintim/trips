-- ROLLBACK of 20261221110000_time_zones.sql. Removes the two guard triggers, the three functions and the two columns. Paste as ONE batch.
-- Nothing else depends on them until the front end that reads trips.time_zone / users.time_zone ships: roll that back first. The column drops DELETE whatever time zones were saved
-- (the migration sets none itself): the last block refuses to run while any trip or person has one, so nothing is lost by accident; remove that block's guard only on purpose.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.trips;
DROP TRIGGER IF EXISTS trg_guard_time_zone ON public.users;
DROP FUNCTION IF EXISTS public.set_my_time_zone(text);
DROP FUNCTION IF EXISTS public._guard_time_zone();
DROP FUNCTION IF EXISTS public._is_valid_time_zone(text);

DO $rb$
DECLARE v_n integer := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trips' AND column_name = 'time_zone') THEN
    EXECUTE 'SELECT count(*) FROM public.trips WHERE time_zone IS NOT NULL' INTO v_n;
    IF v_n > 0 THEN RAISE EXCEPTION 'time zones rollback: % trips have a time zone saved; nothing was changed (this whole batch is one transaction and stops here). Clear them first on purpose.', v_n; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'time_zone') THEN
    EXECUTE 'SELECT count(*) FROM public.users WHERE time_zone IS NOT NULL' INTO v_n;
    IF v_n > 0 THEN RAISE EXCEPTION 'time zones rollback: % people have a time zone saved; nothing was changed. Clear them first on purpose.', v_n; END IF;
  END IF;
END
$rb$;
ALTER TABLE public.trips DROP COLUMN IF EXISTS time_zone;
ALTER TABLE public.users DROP COLUMN IF EXISTS time_zone;

NOTIFY pgrst, 'reload schema';
COMMIT;
