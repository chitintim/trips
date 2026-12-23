-- Takes "Tell the group" away again. Put the previous edge functions back FIRST. The column users.personal_emails_enabled and its guard STAY:
-- dropping it would lose what people have chosen, and nothing older reads it. The guard stays too, so a write of the old switch keeps setting both (nothing is lost for a later
-- re-apply). The group messages already sent go with their table (the history of what was told is lost). Unsubscribe links sent meanwhile keep working with the previous
-- email-unsubscribe function: it reads a reminders-only link as "stop everything".
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.set_email_choices(boolean, boolean, uuid);
DROP FUNCTION IF EXISTS public.tell_group(uuid, text, text, uuid);
DROP FUNCTION IF EXISTS public.group_updates_go_out(uuid);
DROP TABLE IF EXISTS public.trip_updates;
COMMIT;
