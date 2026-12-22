-- OFF SWITCH for the archived-trip guard (20261223110000_trip_lifecycle). Use it if saves start failing because of the guard.
-- One statement, no lock on any guarded table, takes effect for the next write. Effect: archived trips become editable; nothing else changes.
UPDATE public.archive_guard_switch SET enabled = false;

-- To switch it back on:
--   UPDATE public.archive_guard_switch SET enabled = true;
--
-- If the trigger function itself raises even when off (it reads the switch first, so this would mean the function cannot run at all), replace it with an empty one instead;
-- re-running the function from the migration restores it:
--   CREATE OR REPLACE FUNCTION public.guard_archived_trip() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS
--   'BEGIN RETURN CASE WHEN TG_OP = ''DELETE'' THEN OLD ELSE NEW END; END';
