-- Undoes 20261224120000_invites_and_replies_for_someone.sql. THE MEMORY OF EACH PERSON'S OWN ANSWER, WHO WROTE EACH REPLY AND EVERY "show this on the invitation" TICK ARE LOST (the replies themselves and the activity lines stay).
-- Put back with them: an organiser's direct write of somebody's reply is no longer marked, and whoever once made a trip can again switch its replies off.
-- The app then stops offering "reply for someone" by itself (it looks for the columns), and the invitation page shows what it showed before.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP TRIGGER IF EXISTS zz_own_reply ON public.trip_participants;
DROP FUNCTION IF EXISTS public.keep_own_reply();
DROP FUNCTION IF EXISTS public._refuse_own_reply(text, text);
DROP TABLE IF EXISTS public.trip_own_replies;
DROP TRIGGER IF EXISTS zz_clear_participant_reply_mark ON public.trip_participants;
DROP FUNCTION IF EXISTS public.clear_participant_reply_mark();
DROP FUNCTION IF EXISTS public.set_reply_for(uuid, uuid, text, text);
DROP TRIGGER IF EXISTS guard_participant_self_update ON public.trip_participants;
CREATE OR REPLACE FUNCTION public.guard_participant_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce(current_setting('app.trip_lifecycle', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF public.is_admin(v_uid) OR public.is_trip_organizer(OLD.trip_id, v_uid) THEN
    RETURN NEW;
  END IF;
  IF OLD.active IS NOT TRUE AND NEW.active IS TRUE THEN
    RAISE EXCEPTION 'Only an organiser can add someone back to a trip' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.waitlist_offer_expires_at IS NOT NULL AND NEW.waitlist_offer_expires_at IS DISTINCT FROM OLD.waitlist_offer_expires_at THEN
    RAISE EXCEPTION 'Only an organiser can offer a waitlist place' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Only trip organizers may change participant roles' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER guard_participant_self_update
  BEFORE UPDATE OF active, waitlist_offer_expires_at, role ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_self_update();
DROP TRIGGER IF EXISTS zz_guard_trip_invite_message ON public.trips;
DROP FUNCTION IF EXISTS public.guard_trip_invite_message();
ALTER TABLE public.trips DROP COLUMN IF EXISTS message_on_invite_by;
ALTER TABLE public.trips DROP COLUMN IF EXISTS message_on_invite;
ALTER TABLE public.trip_participants DROP COLUMN IF EXISTS reply_set_by;
ALTER TABLE public.trip_participants DROP COLUMN IF EXISTS reply_set_at;
DROP FUNCTION IF EXISTS public.get_invitation_preview(text);
CREATE OR REPLACE FUNCTION public.get_invitation_preview(p_code text)
 RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.name                                   AS trip_name,
    t.location                               AS location,
    t.start_date                             AS start_date,
    t.end_date                               AS end_date,
    t.id::text                               AS accent_seed,
    t.estimated_accommodation_cost::numeric  AS estimated_cost,
    t.accommodation_cost_currency            AS cost_currency,
    (
      SELECT count(*)::int
      FROM public.trip_participants tp
      WHERE tp.trip_id = t.id
        AND tp.confirmation_status = 'confirmed'
        AND tp.active
    )                                        AS confirmed_count,
    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)) AS organizer_first_name
  FROM public.invitations i
  JOIN public.trips t ON t.id = i.trip_id
  LEFT JOIN public.users u ON u.id = t.created_by
  WHERE i.code = upper(p_code)
    AND i.used_by IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND i.trip_id IS NOT NULL;

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_invitation_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invitation_preview(text) TO anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
