-- Takes "Tell the group" away again. Put the previous edge functions back FIRST. The column users.personal_emails_enabled and its guard STAY:
-- dropping it would lose what people have chosen, and nothing older reads it.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.tell_group(uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.group_updates_go_out(uuid);
DROP TABLE IF EXISTS public.trip_updates;
COMMIT;
