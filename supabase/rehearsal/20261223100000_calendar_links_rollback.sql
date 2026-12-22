-- Undo 20261223100000_calendar_links.sql. Every calendar link stops working. Redeploy nothing is needed; delete the trip-calendar function if it was deployed.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP FUNCTION IF EXISTS public.calendar_feed(text);
DROP FUNCTION IF EXISTS public.calendar_link_create(uuid);
DROP FUNCTION IF EXISTS public.calendar_link_revoke(uuid);
DROP FUNCTION IF EXISTS public.calendar_links_list();
DROP TABLE IF EXISTS public.calendar_feed_links;
DROP TRIGGER IF EXISTS zz_row_version ON public.trip_actions;
ALTER TABLE public.trip_actions DROP COLUMN IF EXISTS updated_at;
NOTIFY pgrst, 'reload schema';
COMMIT;
