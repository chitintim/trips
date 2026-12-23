-- Undoes 20261224130000_who_sees_contact_details.sql. Undo 20261224190000 (the users column lockdown) FIRST if it is on: its own rollback restores this file's version of the users rule.
-- THE RECORD OF WHO IS ON A TRIP BY THEIR OWN ACTION IS LOST, and so is who took a place late. A re-apply works the first out again, from the rows of that day, and again needs the
-- time of the contact hotfix. It does NOT reopen what the hotfix closed.
-- Put the previous edge functions back FIRST (the new ones then hold nobody back). Payment handles become readable by everybody active on a shared trip again, codes and booking files by
-- anybody who says "going" at any time, and an added person can again be held on a trip by a payment somebody else records.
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
DROP FUNCTION IF EXISTS public.get_trip_people(uuid);
DROP FUNCTION IF EXISTS public.get_my_profile();
DROP FUNCTION IF EXISTS public.list_users_for_admin();
DROP FUNCTION IF EXISTS public.can_see_payment_details(uuid);
DROP FUNCTION IF EXISTS public.emails_held_back(uuid[]);
DROP FUNCTION IF EXISTS public.get_unplaced_people(uuid);
DROP FUNCTION IF EXISTS public.grant_trip_place(uuid, uuid);
DROP TRIGGER IF EXISTS zz_note_own_participation ON public.trip_participants;
DROP TRIGGER IF EXISTS zz_end_participation ON public.trip_participants;
DROP TRIGGER IF EXISTS zz_note_place ON public.trip_participants;

CREATE OR REPLACE FUNCTION public._can_read_trip_private(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user() AND EXISTS (
    SELECT 1 FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id
    WHERE tp.trip_id = p_trip_id AND tp.user_id = auth.uid() AND tp.active IS TRUE
      AND (tp.role::text = 'organizer' OR t.confirmation_enabled IS NOT TRUE OR tp.confirmation_status::text = 'confirmed'))
$$;

CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trip_participants mine
    JOIN public.trip_participants theirs
      ON theirs.trip_id = mine.trip_id
    WHERE mine.user_id = auth.uid()
      AND mine.active
      AND theirs.user_id = p_other_user
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_participant_removal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT (OLD.active IS TRUE AND NEW.active IS NOT TRUE) THEN
    RETURN NEW;
  END IF;
  -- System callers (service role, SQL editor, cron) are not blocked.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM public._assert_participant_removable(OLD.trip_id, OLD.user_id);
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION public._leave_blockers(p_trip_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role text;
  v_out jsonb := '[]'::jsonb;
  v_pay jsonb;
  v_net numeric;
  v_unconv integer;
  v_base text;
BEGIN
  SELECT tp.role::text INTO v_role FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active;
  IF NOT FOUND THEN
    RETURN jsonb_build_array(jsonb_build_object('code', 'not_member'));
  END IF;
  IF v_role = 'organizer' AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = p_trip_id AND o.user_id <> p_user_id AND o.active AND o.role::text = 'organizer') THEN
    v_out := v_out || jsonb_build_object('code', 'last_organiser');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', 'open_payment', 'direction', CASE WHEN s.from_user_id = p_user_id THEN 'pay' ELSE 'receive' END,
             'other_name', coalesce(nullif(btrim(u.first_name), ''), nullif(btrim(u.full_name), ''), 'someone'), 'amount', s.amount, 'currency', s.currency, 'status', s.status) ORDER BY s.id), '[]'::jsonb)
    INTO v_pay
  FROM public.settlements s
  LEFT JOIN public.users u ON u.id = CASE WHEN s.from_user_id = p_user_id THEN s.to_user_id ELSE s.from_user_id END
  WHERE s.trip_id = p_trip_id AND (s.from_user_id = p_user_id OR s.to_user_id = p_user_id) AND coalesce(s.status, 'confirmed') <> 'confirmed';
  v_out := v_out || v_pay;
  SELECT b.net_minor, b.unconvertible_expenses INTO v_net, v_unconv FROM public.trip_participant_balance_minor(p_trip_id, p_user_id) b;
  SELECT coalesce(t.base_currency, 'GBP') INTO v_base FROM public.trips t WHERE t.id = p_trip_id;
  IF coalesce(v_unconv, 0) > 0 THEN
    v_out := v_out || jsonb_build_object('code', 'missing_rates', 'count', v_unconv);
  ELSIF abs(coalesce(v_net, 0)) > 1 THEN
    v_out := v_out || jsonb_build_object('code', 'balance', 'net_minor', v_net, 'currency', v_base);
  END IF;
  RETURN v_out;
END
$$;

CREATE OR REPLACE FUNCTION public._account_blockers(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_out jsonb := '[]'::jsonb;
  r record;
  b record;
BEGIN
  IF public.is_admin(p_user) THEN
    IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.role::text = 'admin' AND u.id <> p_user AND u.deleted_at IS NULL) THEN
      v_out := v_out || jsonb_build_object('kind', 'only_admin');
    ELSE
      v_out := v_out || jsonb_build_object('kind', 'admin_role');
    END IF;
  END IF;

  IF public._account_is_test_only(p_user) THEN
    RETURN v_out;
  END IF;

  FOR r IN
    SELECT t.id, t.name, t.base_currency, t.end_date, t.status::text AS status, to_jsonb(t) ->> 'archived_at' AS archived_at, t.settlement_snapshot IS NOT NULL AS frozen
      FROM public.trips t WHERE t.id IN (SELECT public._account_trip_ids(p_user)) ORDER BY t.start_date, t.id
  LOOP
    IF r.status IS DISTINCT FROM 'trip_completed' AND r.end_date >= CURRENT_DATE AND r.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = r.id AND p.user_id = p_user AND p.active AND p.role::text = 'organizer')
       AND NOT EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active AND o.role::text = 'organizer')
       AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = r.id AND o.user_id <> p_user AND o.active) THEN
      v_out := v_out || jsonb_build_object('kind', 'last_organiser', 'trip_id', r.id, 'trip_name', r.name);
    END IF;

    SELECT * INTO b FROM public.trip_participant_balance_minor(r.id, p_user);
    IF coalesce(b.unconvertible_expenses, 0) > 0 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance_unknown', 'trip_id', r.id, 'trip_name', r.name, 'archived', r.archived_at IS NOT NULL);
    ELSIF abs(coalesce(b.net_minor, 0)) > 1 THEN
      v_out := v_out || jsonb_build_object('kind', 'balance', 'trip_id', r.id, 'trip_name', r.name, 'amount_minor', b.net_minor, 'currency', coalesce(r.base_currency, 'GBP'),
                                           'archived', r.archived_at IS NOT NULL);
    END IF;

    -- money on its way: somebody said they paid and nobody has confirmed it (confirming works on frozen and archived trips too)
    IF EXISTS (SELECT 1 FROM public.settlements x WHERE x.trip_id = r.id AND (x.from_user_id = p_user OR x.to_user_id = p_user) AND x.status = 'marked_paid') THEN
      v_out := v_out || jsonb_build_object('kind', 'open_payment', 'trip_id', r.id, 'trip_name', r.name);
    END IF;

    -- a receipt they can still answer. Past its deadline, or on a frozen or archived trip, answering is refused, so it must not stand in the way for good.
    IF r.archived_at IS NULL AND NOT r.frozen AND EXISTS (SELECT 1 FROM public.expenses e
                WHERE e.trip_id = r.id AND e.paid_by <> p_user AND e.claims_sent_at IS NOT NULL AND e.claims_closed_at IS NULL AND p_user = ANY (e.participant_ids)
                  AND (e.claim_deadline IS NULL OR e.claim_deadline > now())
                  AND NOT EXISTS (SELECT 1 FROM public.expense_claim_responses x WHERE x.expense_id = e.id AND x.user_id = p_user)) THEN
      v_out := v_out || jsonb_build_object('kind', 'open_receipt', 'trip_id', r.id, 'trip_name', r.name);
    END IF;
  END LOOP;
  RETURN v_out;
END
$$;

CREATE OR REPLACE FUNCTION public.list_addable_people(p_trip_id uuid)
 RETURNS TABLE(id uuid, full_name text, first_name text, last_name text, avatar_url text, avatar_data jsonb, was_removed boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  RETURN QUERY
  SELECT u.id, u.full_name, u.first_name, u.last_name, u.avatar_url, u.avatar_data,
         EXISTS (SELECT 1 FROM public.trip_participants r WHERE r.trip_id = p_trip_id AND r.user_id = u.id AND NOT r.active)
  FROM public.users u
  WHERE u.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = u.id AND a.active)
    AND (
      public.is_admin(v_uid)
      OR EXISTS (
        SELECT 1 FROM public.trip_participants mine
        JOIN public.trip_participants theirs ON theirs.trip_id = mine.trip_id
        WHERE mine.user_id = v_uid AND mine.active AND theirs.user_id = u.id AND theirs.active
      )
    )
  ORDER BY lower(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.first_name), ''), 'zzz')), u.id;
END
$$;

CREATE OR REPLACE FUNCTION public.redeem_invitation(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_inv public.invitations%ROWTYPE;
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_replayed boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to use an invitation.' USING ERRCODE = '42501', HINT = 'not_signed_in';
  END IF;
  IF v_code = '' OR char_length(v_code) > 64 THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;
  IF public.invitation_code_locked_out(v_code) THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;

  -- lock the invitation: two people redeeming the same code at once take turns, so a single-use code is single-use
  SELECT * INTO v_inv FROM public.invitations i WHERE i.code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;

  -- an organiser's trip link is joined only through join_trip_via_link, which honours "switched off" and the use limit
  IF v_inv.multi_use THEN
    RAISE EXCEPTION 'That invitation code is not valid. Check it and try again.' USING ERRCODE = 'P0001', HINT = 'invite_not_found';
  END IF;

  IF v_inv.used_by IS NOT NULL AND v_inv.used_by = v_uid THEN
    -- the same person again (a retry, a double tap, a page reload): fine, and the trip place below is re-checked rather than trusted
    v_replayed := true;
  ELSIF v_inv.used_by IS NOT NULL THEN
    RAISE EXCEPTION 'This invitation has already been used. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_used';
  ELSE
    IF v_inv.expires_at IS NOT NULL AND v_inv.expires_at < now() THEN
        RAISE EXCEPTION 'This invitation has expired. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_expired';
    END IF;
    IF v_inv.current_uses >= coalesce(v_inv.max_uses, 1) THEN
        RAISE EXCEPTION 'This invitation has already been used. Ask your organiser for a new one.' USING ERRCODE = 'P0001', HINT = 'invite_used';
    END IF;
    IF v_inv.trip_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = v_inv.trip_id AND tp.user_id = v_uid AND NOT tp.active) THEN
      -- an organiser took this person off the trip: an invitation does not undo that (the code stays unused)
      RAISE EXCEPTION 'You were taken off this trip. Ask an organiser to add you back.' USING ERRCODE = 'P0001', HINT = 'removed';
    END IF;
    UPDATE public.invitations i
       SET used_by = v_uid, used_at = now(), current_uses = i.current_uses + 1, status = 'pending_verification'::public.invitation_status
     WHERE i.id = v_inv.id;
  END IF;

  IF v_inv.trip_id IS NOT NULL THEN
    -- A new person starts as "no reply yet" (the column defaults). Someone who is already on the trip keeps their place, role and answer.
    INSERT INTO public.trip_participants (trip_id, user_id, role)
    VALUES (v_inv.trip_id, v_uid, 'participant')
    ON CONFLICT (trip_id, user_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('invitation_id', v_inv.id, 'trip_id', v_inv.trip_id, 'replayed', v_replayed);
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
DROP FUNCTION IF EXISTS public.end_participation();
DROP FUNCTION IF EXISTS public.note_place();
DROP FUNCTION IF EXISTS public._has_place(uuid, uuid);
DROP FUNCTION IF EXISTS public._places_closed(uuid);
DROP FUNCTION IF EXISTS public._never_chose(uuid, uuid);
DROP FUNCTION IF EXISTS public._note_own_join(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public._counts_as_joining(text, text);
DROP TABLE IF EXISTS public.trip_late_places;
DROP TABLE IF EXISTS public.trip_joins;
NOTIFY pgrst, 'reload schema';
COMMIT;
