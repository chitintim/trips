-- Undoes 20261224130000_who_sees_contact_details.sql. THE RECORD OF WHO IS ON A TRIP BY THEIR OWN ACTION IS LOST (a re-apply works it out again from what is on the trip).
-- Put the previous edge functions back FIRST (the new ones then hold nobody back). Payment handles become readable by everybody active on a shared trip again.
-- The app then reads the handles and the free text the old way (the functions are gone). Do NOT run it after the users column lockdown draft has been applied.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP POLICY IF EXISTS "Payment handles readable by those who may pay" ON public.payment_handles;
DROP POLICY IF EXISTS "Payment handles readable by self and active co-participants" ON public.payment_handles;
CREATE POLICY "Payment handles readable by self and active co-participants"
  ON public.payment_handles FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.shares_active_trip_with(user_id));
DROP FUNCTION IF EXISTS public.get_payees(uuid[]);
DROP FUNCTION IF EXISTS public.get_trip_emails(uuid);
DROP FUNCTION IF EXISTS public.get_my_profile();
DROP FUNCTION IF EXISTS public.list_users_for_admin();
DROP FUNCTION IF EXISTS public.can_see_payment_details(uuid);
DROP FUNCTION IF EXISTS public.emails_held_back(uuid[]);
DROP TRIGGER IF EXISTS zz_note_own_participation ON public.trip_participants;
DROP TRIGGER IF EXISTS zz_note_redemption ON public.invitation_redemptions;
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT tgrelid::regclass AS t FROM pg_trigger WHERE tgname = 'zz_note_own_action' LOOP
    EXECUTE format('DROP TRIGGER zz_note_own_action ON %s', r.t);
  END LOOP;
END
$$;
CREATE OR REPLACE FUNCTION public.join_trip_via_link(p_code text, p_user_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid;
  v_inv public.invitations%ROWTYPE;
  v_part public.trip_participants%ROWTYPE;
  v_returning boolean := false;
  v_code text := upper(btrim(coalesce(p_code, '')));
BEGIN
  IF auth.role() = 'service_role' AND auth.uid() IS NULL THEN
    v_uid := p_user_id;
  ELSE
    v_uid := auth.uid();
    IF p_user_id IS NOT NULL AND p_user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'You can only join a trip as yourself' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
  END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Please sign in first' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid) THEN
    RAISE EXCEPTION 'That account does not exist' USING ERRCODE = '22023', HINT = 'no_account';
  END IF;
  IF v_code = '' OR public.invitation_code_locked_out(v_code) THEN
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;

  SELECT * INTO v_inv FROM public.invitations i WHERE i.code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(v_code, false, 'join_trip_via_link');
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;
  -- a single-use code (with or without a trip) is for redeem_invitation: the app tries this function first, then that one
  IF NOT v_inv.multi_use THEN
    RAISE EXCEPTION 'This is a personal invitation code, not a trip link' USING ERRCODE = '22023', HINT = 'not_a_link';
  END IF;
  IF v_inv.trip_id IS NULL THEN
    RAISE EXCEPTION 'This invite link is not valid. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'not_found';
  END IF;

  -- someone already on the trip is simply sent to it: no use is counted, nothing is changed
  SELECT * INTO v_part FROM public.trip_participants tp WHERE tp.trip_id = v_inv.trip_id AND tp.user_id = v_uid;
  IF FOUND AND v_part.active THEN
    RETURN jsonb_build_object('trip_id', v_inv.trip_id, 'joined', false, 'already_member', true);
  END IF;
  IF FOUND AND NOT v_part.active THEN
    IF v_part.left_at IS NULL THEN
      RAISE EXCEPTION 'An organiser took you off this trip. Ask them to add you back.' USING ERRCODE = '42501', HINT = 'removed';
    END IF;
    v_returning := true;
  END IF;

  IF v_inv.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'This invite link has been switched off. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'revoked';
  END IF;
  IF v_inv.max_uses IS NOT NULL AND v_inv.current_uses >= v_inv.max_uses THEN
    RAISE EXCEPTION 'This invite link has been used by as many people as it allows. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'used_up';
  END IF;
  IF v_inv.expires_at IS NOT NULL AND v_inv.expires_at <= now() THEN
    RAISE EXCEPTION 'This invite link has run out. Ask an organiser for a new one.' USING ERRCODE = '22023', HINT = 'expired';
  END IF;
  IF EXISTS (SELECT 1 FROM public.trips t WHERE t.id = v_inv.trip_id AND t.archived_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This trip is archived, so nobody can join it just now.' USING ERRCODE = 'P0001', HINT = 'archived';
  END IF;

  IF v_returning THEN
    PERFORM set_config('app.trip_lifecycle', '1', true);
    UPDATE public.trip_participants SET active = true, role = 'participant' WHERE trip_id = v_inv.trip_id AND user_id = v_uid;
    PERFORM set_config('app.trip_lifecycle', '', true);
  ELSE
    INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_inv.trip_id, v_uid, 'participant') ON CONFLICT (trip_id, user_id) DO NOTHING;
  END IF;
  INSERT INTO public.invitation_redemptions (invitation_id, user_id, trip_id) VALUES (v_inv.id, v_uid, v_inv.trip_id) ON CONFLICT DO NOTHING;

  PERFORM set_config('app.invite_link_redeem', '1', true);
  UPDATE public.invitations
  SET current_uses = current_uses + 1,
      expires_at = CASE WHEN max_uses IS NOT NULL AND current_uses + 1 >= max_uses THEN least(coalesce(expires_at, now()), now() - interval '1 second') ELSE expires_at END
  WHERE id = v_inv.id;
  PERFORM set_config('app.invite_link_redeem', '', true);

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (v_inv.trip_id, v_uid, 'participant_joined', jsonb_build_object('type', 'participant', 'id', v_uid, 'label', 'participant'), jsonb_build_object('user_id', v_uid, 'via', 'link'));

  RETURN jsonb_build_object('trip_id', v_inv.trip_id, 'joined', true, 'already_member', false);
END
$$;

DROP FUNCTION IF EXISTS public.note_own_participation();
DROP FUNCTION IF EXISTS public.note_own_action();
DROP FUNCTION IF EXISTS public.note_redemption();
DROP FUNCTION IF EXISTS public._note_own_join(uuid, uuid, text);
DROP TABLE IF EXISTS public.trip_joins;
NOTIFY pgrst, 'reload schema';
COMMIT;
