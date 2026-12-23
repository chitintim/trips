SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Who sees payment details and email addresses (fourth batch, review 115 section 2, as tightened by the security review 117 findings M1 and M2).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   * ADDING SOMEBODY CREATES NO TRUST. trip_joins records, per trip, that a person is on it BY THEIR OWN ACTION: they made the trip, used its invite (link or code), or did something on it
--     themselves while signed in (answered "Are you coming?", added an expense, a payment, a claim, a vote, a note, a plan or travel entry, ticked a to-do). Until then, for that person on
--     that trip: nobody reads their payment details or email address through it, and they get no email arising from it. Leaving the trip forgets it. Only the database writes it.
--   * Payment details (payment_handles and the older free text, users.payment_details, through get_payees) of person X are readable by X, and by somebody who is active on a trip X is on by
--     their own action AND is that trip's organiser, or is going on it, or the trip does not ask "Are you coming?". Nobody else: not the waitlist, not "not sure", not "no reply", not "not
--     going", whatever money they have on the trip (anything they could record themselves unlocks nothing). Somebody not going who owes money asks an organiser.
--   * get_trip_emails(trip): the addresses of the people on a trip by their own action, for its active organisers and site admins only.
--   * get_my_profile(): your own whole row. list_users_for_admin(): every row, site admins only.
--   * emails_held_back(trips): for the sending functions only.
--   * A deleted account's left-over sign-in gets nothing from any of them.
--
-- WHAT DOES NOT CHANGE YET: the users row itself. Anybody active on a shared trip (added or not) can still read a person's name, address and free-text field straight from the table, because
-- the app that is live today reads whole rows. Closing that is a LATER step with its own approval, at least 7 days after the new app is live: supabase/drafts/users_column_lockdown.sql.draft.
--
-- WHO IS ALREADY JOINED when this is applied: everybody with a reply, expense, payment, claim, note, vote, travel entry or to-do tick of their own on the trip, who used its invite, or who
-- made it. The pre-flight counts the people left over (no name is read out).
--
-- OLD SCREENS keep working: they read the same tables; for somebody who does not pass the rule the handles simply come back empty.
-- DEPENDS ON: 20261223120000 (is_active_user), 20261223130000 (payment_handles) and 20261224120000 (reply_set_by). NOT on the money lockdown: before or after it.
-- REPLACES: the SELECT policy of payment_handles; join_trip_via_link(text,uuid), latest in 20261223110000, md5(prosrc) ffdc01bc0d8655fd8d25532377eab952 (one added note in the "already on the trip" path).
-- RE-RUNNABLE (the backfill runs only when the table is first made). ROLLBACK: supabase/rehearsal/20261224130000_who_sees_contact_details_rollback.sql.

DO $$
BEGIN
  IF to_regclass('public.payment_handles') IS NULL OR to_regprocedure('public.set_payment_handles(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'contact details: apply 20261223130000 (payment handles) first';
  END IF;
  IF to_regprocedure('public.is_active_user()') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL OR to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'contact details: the helpers of the third release are missing; this is not the expected database';
  END IF;
  IF to_regclass('public.settlement_carryovers') IS NULL OR to_regclass('public.expense_item_claims') IS NULL THEN
    RAISE EXCEPTION 'contact details: the money tables are not the expected ones';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name = 'reply_set_by') THEN
    RAISE EXCEPTION 'contact details: apply 20261224120000 (replies for somebody) first';
  END IF;
  IF to_regclass('public.expense_history') IS NULL OR to_regclass('public.invitation_redemptions') IS NULL THEN
    RAISE EXCEPTION 'contact details: the third release is missing; this is not the expected database';
  END IF;
  -- first run only: the body this replaces must be the one it was written against
  IF to_regclass('public.trip_joins') IS NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure('public.join_trip_via_link(text,uuid)')) IS DISTINCT FROM 'ffdc01bc0d8655fd8d25532377eab952' THEN
    RAISE EXCEPTION 'contact details: join_trip_via_link is not the version of 20261223110000; look at it before applying';
  END IF;
  IF to_regprocedure('public.can_see_payment_details(uuid)') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'payment_handles' AND policyname = 'Payment handles readable by self and active co-participants') THEN
    RAISE EXCEPTION 'contact details: payment_handles does not have the read rule this file replaces; look at it before applying';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. On the trip by their own action
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.trip_joins') IS NOT NULL THEN
    RETURN;   -- the backfill runs only once
  END IF;
  CREATE TABLE public.trip_joins (
    trip_id   uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
    user_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (trip_id, user_id)
  );
  INSERT INTO public.trip_joins (trip_id, user_id)
  WITH own(trip_id, user_id) AS (
    SELECT tp.trip_id, tp.user_id FROM public.trip_participants tp
     WHERE tp.reply_set_by IS NULL AND (coalesce(tp.confirmation_status::text, 'pending') <> 'pending' OR tp.confirmation_note IS NOT NULL OR coalesce(tp.conditional_type::text, 'none') <> 'none')
    UNION ALL SELECT t.id, t.created_by FROM public.trips t
    UNION ALL SELECT h.trip_id, h.actor FROM public.expense_history h
    -- an expense older than the history: its payer is taken to have recorded it
    UNION ALL SELECT e.trip_id, e.paid_by FROM public.expenses e WHERE NOT EXISTS (SELECT 1 FROM public.expense_history h WHERE h.expense_id = e.id AND h.action = 'create')
    UNION ALL SELECT p.trip_id, p.created_by FROM public.settlements p
    UNION ALL SELECT e.trip_id, coalesce(c.created_by, c.user_id) FROM public.expense_item_claims c JOIN public.expenses e ON e.id = c.expense_id
    UNION ALL SELECT e.trip_id, r.user_id FROM public.expense_claim_responses r JOIN public.expenses e ON e.id = r.expense_id
    UNION ALL SELECT n.trip_id, n.user_id FROM public.trip_notes n
    UNION ALL SELECT s.trip_id, c.user_id FROM public.comments c JOIN public.planning_sections s ON s.id = coalesce(c.section_id, (SELECT o.section_id FROM public.options o WHERE o.id = c.option_id))
    UNION ALL SELECT s.trip_id, v.user_id FROM public.option_votes v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id
    UNION ALL SELECT s.trip_id, v.user_id FROM public.selections v JOIN public.options o ON o.id = v.option_id JOIN public.planning_sections s ON s.id = o.section_id
    UNION ALL SELECT s.trip_id, q.user_id FROM public.question_passes q JOIN public.planning_sections s ON s.id = q.section_id
    UNION ALL SELECT v.trip_id, v.created_by FROM public.trip_timeline_events v
    UNION ALL SELECT a.trip_id, a.user_id FROM public.trip_action_completions a
    UNION ALL SELECT k.trip_id, k.done_by FROM public.trip_checklists k
    UNION ALL SELECT r.trip_id, r.user_id FROM public.invitation_redemptions r
    UNION ALL SELECT i.trip_id, i.used_by FROM public.invitations i
  )
  SELECT DISTINCT p.trip_id, p.user_id FROM public.trip_participants p JOIN own o ON o.trip_id = p.trip_id AND o.user_id = p.user_id
   WHERE p.left_at IS NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.user_id);
END
$$;
COMMENT ON TABLE public.trip_joins IS 'The person is on the trip by their own action. Written only by the database''s own triggers; no signed-in person reads or writes it.';
ALTER TABLE public.trip_joins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_joins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_joins TO service_role;
SELECT public.attach_deleted_account_guards();

-- only somebody actively on the trip is ever noted
CREATE OR REPLACE FUNCTION public._note_own_join(p_trip_id uuid, p_user_id uuid, p_how text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.trip_joins (trip_id, user_id)
  SELECT tp.trip_id, tp.user_id FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active
  ON CONFLICT (trip_id, user_id) DO NOTHING
$$;
REVOKE ALL ON FUNCTION public._note_own_join(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- their own place or answer (auth.uid() is the person: an organiser writing it is somebody else); leaving forgets it
CREATE OR REPLACE FUNCTION public.note_own_participation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.left_at IS NOT NULL AND OLD.left_at IS NULL THEN
      DELETE FROM public.trip_joins j WHERE j.trip_id = NEW.trip_id AND j.user_id = NEW.user_id;
      RETURN NULL;
    END IF;
  END IF;
  IF auth.uid() = NEW.user_id THEN
    PERFORM public._note_own_join(NEW.trip_id, NEW.user_id, 'participant');
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.note_own_participation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_note_own_participation ON public.trip_participants;
CREATE TRIGGER zz_note_own_participation AFTER INSERT OR UPDATE OF confirmation_status, confirmation_note, conditional_type, conditional_date, conditional_user_ids, left_at ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.note_own_participation();

-- something the signed-in person did on a trip. TG_ARGV[0] says how the row leads to its trip.
CREATE OR REPLACE FUNCTION public.note_own_action()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row jsonb;
  v_trip uuid;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;
  v_row := to_jsonb(NEW);
  IF TG_ARGV[0] = 'trip' THEN
    v_trip := (v_row ->> 'trip_id')::uuid;
  ELSIF TG_ARGV[0] = 'expense' THEN
    SELECT e.trip_id INTO v_trip FROM public.expenses e WHERE e.id = (v_row ->> 'expense_id')::uuid;
  ELSIF TG_ARGV[0] = 'invitation' THEN
    IF (v_row ->> 'used_by')::uuid IS DISTINCT FROM v_uid THEN
      RETURN NULL;
    END IF;
    v_trip := (v_row ->> 'trip_id')::uuid;
  ELSE  -- a question or one of its options
    SELECT s.trip_id INTO v_trip FROM public.planning_sections s
     WHERE s.id = coalesce((v_row ->> 'section_id')::uuid, (SELECT o.section_id FROM public.options o WHERE o.id = (v_row ->> 'option_id')::uuid));
  END IF;
  IF v_trip IS NOT NULL THEN
    PERFORM public._note_own_join(v_trip, v_uid, TG_TABLE_NAME);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.note_own_action() FROM PUBLIC, anon, authenticated;

-- redeemed through the sign-up function (service role: no signed-in person, the row names them)
CREATE OR REPLACE FUNCTION public.note_redemption()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public._note_own_join(NEW.trip_id, NEW.user_id, 'invite');
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.note_redemption() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_note_redemption ON public.invitation_redemptions;
CREATE TRIGGER zz_note_redemption AFTER INSERT ON public.invitation_redemptions FOR EACH ROW EXECUTE FUNCTION public.note_redemption();

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('expenses', 'INSERT OR UPDATE', 'trip'), ('settlements', 'INSERT OR UPDATE', 'trip'), ('trip_notes', 'INSERT OR UPDATE', 'trip'),
      ('trip_timeline_events', 'INSERT OR UPDATE', 'trip'), ('trip_action_completions', 'INSERT', 'trip'), ('trip_checklists', 'INSERT OR UPDATE', 'trip'),
      ('expense_item_claims', 'INSERT OR UPDATE', 'expense'), ('expense_claim_responses', 'INSERT OR UPDATE', 'expense'),
      ('option_votes', 'INSERT OR UPDATE', 'question'), ('selections', 'INSERT OR UPDATE', 'question'), ('question_passes', 'INSERT OR UPDATE', 'question'),
      ('comments', 'INSERT', 'question'), ('invitations', 'UPDATE OF used_by', 'invitation')) AS x(t, ev, how)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zz_note_own_action ON public.%I', r.t);
    EXECUTE format('CREATE TRIGGER zz_note_own_action AFTER %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.note_own_action(%L)', r.ev, r.t, r.how);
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
    -- added by an organiser, and now pressing the trip's own live link: that is accepting it (review 117, M2)
    IF v_inv.revoked_at IS NULL AND (v_inv.expires_at IS NULL OR v_inv.expires_at > now()) THEN
      PERFORM public._note_own_join(v_inv.trip_id, v_uid, 'invite');
    END IF;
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
REVOKE ALL ON FUNCTION public.join_trip_via_link(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_trip_via_link(text, uuid) TO authenticated, service_role;

-- for the functions that send email: "trip:person" for everybody on these trips who is not there by their own action. Service role only.
CREATE OR REPLACE FUNCTION public.emails_held_back(p_trip_ids uuid[])
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(tp.trip_id::text || ':' || tp.user_id::text), '[]'::jsonb)
  FROM public.trip_participants tp
  WHERE tp.trip_id = ANY (p_trip_ids) AND NOT EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = tp.trip_id AND j.user_id = tp.user_id)
$$;
REVOKE ALL ON FUNCTION public.emails_held_back(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emails_held_back(uuid[]) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Who reads what
-- ---------------------------------------------------------------------------------------------------------------------
-- "you" is the signed-in person; p_owner is whose details are asked for. No other argument, so nobody can ask on somebody else's behalf.
CREATE OR REPLACE FUNCTION public.can_see_payment_details(p_owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user() AND (p_owner = auth.uid() OR EXISTS (
    SELECT 1
    FROM public.trip_participants me
    JOIN public.trip_participants them ON them.trip_id = me.trip_id AND them.user_id = p_owner AND them.active
    JOIN public.trip_joins j ON j.trip_id = them.trip_id AND j.user_id = them.user_id
    JOIN public.trips t ON t.id = me.trip_id
    WHERE me.user_id = auth.uid() AND me.active
      AND (me.role::text = 'organizer' OR t.confirmation_enabled IS NOT TRUE OR me.confirmation_status::text = 'confirmed')))
$$;

DROP POLICY IF EXISTS "Payment handles readable by self and active co-participants" ON public.payment_handles;
DROP POLICY IF EXISTS "Payment handles readable by those who may pay" ON public.payment_handles;
CREATE POLICY "Payment handles readable by those who may pay" ON public.payment_handles FOR SELECT TO authenticated
  USING (public.can_see_payment_details(user_id));

CREATE OR REPLACE FUNCTION public.get_payees(p_ids uuid[])
RETURNS TABLE (user_id uuid, handles jsonb, payment_details jsonb, added_at timestamptz, changed_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF cardinality(p_ids) > 50 THEN
    RAISE EXCEPTION 'Ask for at most 50 people at a time.' USING ERRCODE = '22023', HINT = 'too_many';
  END IF;
  RETURN QUERY
    SELECT u.id, h.handles, u.payment_details, h.added_at, h.changed_at
    FROM public.users u
    LEFT JOIN public.payment_handles h ON h.user_id = u.id
    WHERE u.id = ANY (p_ids) AND u.deleted_at IS NULL AND public.can_see_payment_details(u.id);
END
$$;

-- people on the trip now (not removed, not left) and there by their own action, plus the asker, for its organisers and site admins
CREATE OR REPLACE FUNCTION public.get_trip_emails(p_trip_id uuid)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NOT (coalesce(public.is_admin(auth.uid()), false) OR coalesce(public.is_trip_organizer(p_trip_id, auth.uid()), false)) THEN
    RAISE EXCEPTION 'Only an organiser can see email addresses.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
  RETURN QUERY
    SELECT u.id, u.email::text
    FROM public.trip_participants tp
    JOIN public.users u ON u.id = tp.user_id AND u.deleted_at IS NULL
    WHERE tp.trip_id = p_trip_id AND tp.active
      AND (u.id = auth.uid() OR EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = tp.trip_id AND j.user_id = tp.user_id));
END
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS SETOF public.users
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  RETURN QUERY SELECT u.* FROM public.users u WHERE u.id = auth.uid();
END
$$;

CREATE OR REPLACE FUNCTION public.list_users_for_admin()
RETURNS SETOF public.users
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.' USING ERRCODE = '42501', HINT = 'not_authenticated';
  END IF;
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF NOT coalesce(public.is_admin(auth.uid()), false) THEN
    RAISE EXCEPTION 'Only a site admin can see this list.' USING ERRCODE = '42501', HINT = 'not_admin';
  END IF;
  RETURN QUERY SELECT u.* FROM public.users u ORDER BY u.created_at DESC, u.id;
END
$$;

REVOKE ALL ON FUNCTION public.can_see_payment_details(uuid), public.get_payees(uuid[]), public.get_trip_emails(uuid), public.get_my_profile(), public.list_users_for_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_payment_details(uuid), public.get_payees(uuid[]), public.get_trip_emails(uuid), public.get_my_profile(), public.list_users_for_admin() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
