SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Who sees payment details and email addresses, and who has a place (fourth batch, review 115 section 2, as tightened by the security reviews 117 and 122).
--
-- WHAT CHANGES, IN PLAIN WORDS
--   * ADDING SOMEBODY CREATES NO TRUST. trip_joins records, per trip, that a person CHOSE to be on it. One function says what counts (_counts_as_joining): they made the trip,
--     used its invite link or invitation code themselves, or themselves replied that they are coming or might come (going, not sure, "if ...", joined the waitlist).
--     A refusal ("not going", leaving) and every reaction to something another person did (disputing or confirming a payment, answering a question, claiming a line, voting,
--     commenting, being assigned anything) counts for nothing, and so does everything somebody else writes. Leaving or being removed ends it. Only the database writes it.
--     Until then, for that person on that trip: nobody reads their payment details or email address through it, and they get no email arising from it.
--   * Payment details (payment_handles and the older free text, users.payment_details, through get_payees) of person X are readable by X, and by somebody who is active on a trip X
--     is on by their own action AND has a place on it. Nobody else, whatever money they have on the trip. Somebody not going who owes money asks an organiser.
--   * A PLACE: an active organiser; or somebody going (or anybody active where the trip asks no replies) who did not take that place themselves after it closed. A trip is closed for
--     new places when it has ended, is archived or completed, or (where it asks "Are you coming?") the reply-by day has passed or it is booked or under way. Saying "going" then is
--     still recorded (old screens and late replies work as before) but opens no codes, booking files or payment details until an organiser gives the place (grant_trip_place, or any
--     organiser's write of the reply), or the person takes a waitlist place that was offered to them.
--   * The users row (names, and until the last step everything else in it) of somebody who has NOT joined a trip is visible through it only while one of its organisers is still on a
--     trip with them that they did join: a removed link holder cannot keep reading people by adding them to a trip of their own.
--   * list_addable_people: a shared trip counts only where the other person is on it by their own action.
--   * Somebody who never chose to be on a trip can leave it whatever another person has recorded against them there, and having left, it no longer stands in the way of deleting their account.
--   * get_trip_emails(trip): the addresses of the people on a trip by their own action, for its active organisers and site admins only.
--   * get_trip_people(trip): names and pictures, nothing else, of everybody who has ever been on the trip, for the people on it now.
--   * get_my_profile(): your own whole row. list_users_for_admin(): every row, site admins only.
--   * emails_held_back(trips): for the sending functions only.
--   * A deleted account's left-over sign-in gets nothing from any of them.
--
-- WHAT DOES NOT CHANGE YET: the users row itself. Anybody active on a shared trip can still read a person's name, address and free-text field straight from the table, because the
-- app that is live today reads whole rows. Closing that is the LAST step, 20261224190000_last_step_users_column_lockdown.sql, applied only once the new app is live.
--
-- WHO IS ALREADY JOINED when this is applied (review 122, M2): nothing that somebody else could have written is read. EVERY participant row made before the contact hotfix
-- (20261223147000) went on is trusted. A row made after it needs a real action: the person used the invite, or made the trip. "After" is the row's own time, and, because an organiser
-- can change that, also any "added by an organiser" line in the activity log (which no client can change or remove).
-- THE CUT-OFF is one documented constant, the moment the contact hotfix went on in production: 2026-12-24 02:40:34+00 (review/125). The engineer states it in the same
-- transaction, written exactly so:  SET LOCAL contacts.hotfix_applied_at = '2026-12-24 02:40:34+00';  Any other value, or none, and the file fails and changes nothing;
-- it also fails where supabase_migrations.schema_migrations has no row for 20261223147000. It never assumes "now" and accepts no other past time (review 127, note 3).
--
-- OLD SCREENS keep working: they read the same tables; for somebody who does not pass the rule the handles simply come back empty.
-- DEPENDS ON: 20261223147000 (the contact hotfix), 20261224110000 (codes and booking files) and 20261224120000 (reply_set_by). NOT on the money lockdown: before or after it.
-- REPLACES (md5(prosrc) checked on the first run): join_trip_via_link (…110000 of 23), redeem_invitation (…140000 of 22), list_addable_people and _account_blockers (…120000 of 23),
--   _leave_blockers (…110000 of 23), guard_participant_removal and shares_trip_with (…090000 of 21), _can_read_trip_private (…110000 of 24); and the SELECT policy of payment_handles.
-- RE-RUNNABLE (the backfill runs only when the table is first made). ROLLBACK: supabase/rehearsal/20261224130000_who_sees_contact_details_rollback.sql.

DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.payment_handles') IS NULL OR to_regprocedure('public.set_payment_handles(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'contact details: apply 20261223130000 (payment handles) first';
  END IF;
  IF to_regprocedure('public.is_active_user()') IS NULL OR to_regprocedure('public.is_admin(uuid)') IS NULL OR to_regprocedure('public.is_trip_organizer(uuid,uuid)') IS NULL
     OR to_regprocedure('public._assert_active_manager(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'contact details: the helpers of the third release are missing; this is not the expected database';
  END IF;
  IF to_regclass('public.settlement_carryovers') IS NULL OR to_regclass('public.expense_item_claims') IS NULL THEN
    RAISE EXCEPTION 'contact details: the money tables are not the expected ones';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name = 'reply_set_by') THEN
    RAISE EXCEPTION 'contact details: apply 20261224120000 (replies for somebody) first';
  END IF;
  IF to_regclass('public.expense_history') IS NULL OR to_regclass('public.invitation_redemptions') IS NULL OR to_regprocedure('public._can_read_trip_private(uuid)') IS NULL THEN
    RAISE EXCEPTION 'contact details: the third release or 20261224110000 is missing; this is not the expected database';
  END IF;
  -- the hotfix comes first: without it anybody can still write a participant row
  IF has_table_privilege('authenticated', 'public.trip_participants', 'INSERT') THEN
    RAISE EXCEPTION 'contact details: apply the hotfix 20261223147000_contact_exposure_hotfix first';
  END IF;
  -- first run only: the bodies this replaces must be the ones it was written against
  IF to_regclass('public.trip_joins') IS NULL THEN
    FOR r IN SELECT * FROM (VALUES
        ('public.join_trip_via_link(text,uuid)', 'ffdc01bc0d8655fd8d25532377eab952'), ('public.redeem_invitation(text)', 'fc69eb3e084b41a690ba8ee7d91be227'),
        ('public.list_addable_people(uuid)', 'f890d2fb8e6e90d7087f9fa656f1a343'), ('public._leave_blockers(uuid,uuid)', '10483a367aa7f1fcb6693ebb453e63c8'),
        ('public._account_blockers(uuid)', '536a6cae46022ba5002d6e2d220bae53'), ('public.guard_participant_removal()', '9275d4bfa690770cd727ca25c771267f'),
        ('public.shares_trip_with(uuid)', '8bb7d59444fd0bc48cc116552ffb9b8e'), ('public._can_read_trip_private(uuid)', '5ef0009c120bba24ee644fb9628950bc')) AS x(f, m)
    LOOP
      IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.f)) IS DISTINCT FROM r.m THEN
        RAISE EXCEPTION 'contact details: % is not the version this file replaces; look at it before applying', r.f;
      END IF;
    END LOOP;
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
-- THE definition of "joined by own action". Everything that records it asks this and nothing else.
CREATE OR REPLACE FUNCTION public._counts_as_joining(p_kind text, p_reply text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(CASE p_kind
    WHEN 'made_trip' THEN true
    WHEN 'invite_link' THEN true     -- used the trip's link themselves
    WHEN 'invite_code' THEN true     -- used a personal invitation themselves
    WHEN 'reply' THEN p_reply IN ('confirmed', 'interested', 'conditional', 'waitlist')   -- coming, or might come; never "declined"
    ELSE false                       -- every reaction to something another person did, and anything not named here
  END, false)
$$;
REVOKE ALL ON FUNCTION public._counts_as_joining(text, text) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_cut CONSTANT timestamptz := '2026-12-24 02:40:34+00';
  v_given text := current_setting('contacts.hotfix_applied_at', true);
  v_recorded boolean := false;
BEGIN
  IF to_regclass('public.trip_joins') IS NOT NULL THEN
    RETURN;   -- the backfill runs only once
  END IF;
  IF v_given IS DISTINCT FROM '2026-12-24 02:40:34+00' THEN
    RAISE EXCEPTION 'contact details: the cut-off must be stated exactly. In the same transaction, before this file: SET LOCAL contacts.hotfix_applied_at = ''2026-12-24 02:40:34+00''; (given: %). Nothing was changed.', coalesce(nullif(v_given, ''), 'nothing');
  END IF;
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261223147000')$q$ INTO v_recorded;
  END IF;
  IF NOT v_recorded THEN
    RAISE EXCEPTION 'contact details: the hotfix 20261223147000 is not in supabase_migrations.schema_migrations. Apply it and record it first. Nothing was changed.';
  END IF;

  CREATE TABLE public.trip_joins (
    trip_id   uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
    user_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    joined_at timestamptz NOT NULL DEFAULT now(),
    ended_at  timestamptz,           -- left or removed: kept, so their name stays on what they did; it gives nothing else
    PRIMARY KEY (trip_id, user_id)
  );
  INSERT INTO public.trip_joins (trip_id, user_id, ended_at)
  SELECT p.trip_id, p.user_id, CASE WHEN p.active AND p.left_at IS NULL THEN NULL ELSE coalesce(p.left_at, now()) END
    FROM public.trip_participants p
   WHERE EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.user_id)
     AND (
       -- there before the hotfix (and not added again by an organiser since)
       (p.created_at < v_cut AND NOT EXISTS (
          SELECT 1 FROM public.activity_feed a
           WHERE a.trip_id = p.trip_id AND a.verb = 'participant_joined' AND a.metadata ->> 'via' = 'organiser' AND a.metadata ->> 'user_id' = p.user_id::text
             AND a.actor IS DISTINCT FROM p.user_id AND a.created_at >= v_cut
             AND EXISTS (SELECT 1 FROM public.trip_participants o WHERE o.trip_id = a.trip_id AND o.user_id = a.actor AND o.role::text = 'organizer'
                          UNION ALL SELECT 1 FROM public.users o WHERE o.id = a.actor AND o.role::text = 'admin')))
       -- or it was their own doing: only the database writes a redemption, and a trip's maker cannot be changed
       OR EXISTS (SELECT 1 FROM public.invitation_redemptions r WHERE r.trip_id = p.trip_id AND r.user_id = p.user_id)
       OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p.trip_id AND t.created_by = p.user_id)
     );
END
$$;
COMMENT ON TABLE public.trip_joins IS 'The person chose to be on the trip (_counts_as_joining); ended_at once they left or were removed. Written only by the database; no signed-in person reads or writes it.';
ALTER TABLE public.trip_joins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_joins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_joins TO service_role;
CREATE INDEX IF NOT EXISTS trip_joins_user_idx ON public.trip_joins (user_id);

-- places a person took for themself after the trip had closed: they are recorded as going, but it is not a place until an organiser gives it
CREATE TABLE IF NOT EXISTS public.trip_late_places (
  trip_id   uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id   uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (trip_id, user_id)
);
ALTER TABLE public.trip_late_places ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_late_places FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_late_places TO service_role;
SELECT public.attach_deleted_account_guards();

-- only somebody actively on the trip, and only for something that counts
CREATE OR REPLACE FUNCTION public._note_own_join(p_trip_id uuid, p_user_id uuid, p_kind text, p_reply text DEFAULT NULL)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO public.trip_joins AS j (trip_id, user_id)
  SELECT tp.trip_id, tp.user_id FROM public.trip_participants tp
   WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active AND public._counts_as_joining(p_kind, p_reply)
  ON CONFLICT (trip_id, user_id) DO UPDATE SET ended_at = NULL, joined_at = now() WHERE j.ended_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public._note_own_join(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

-- never chose to be on it: no join of any time, and nothing of their own recorded there (the history of an expense is written by the database from the sign-in)
CREATE OR REPLACE FUNCTION public._never_chose(p_trip_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = p_trip_id AND j.user_id = p_user_id)
     AND NOT EXISTS (SELECT 1 FROM public.expense_history h WHERE h.trip_id = p_trip_id AND h.actor = p_user_id)
$$;
REVOKE ALL ON FUNCTION public._never_chose(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- closed for new places, on the trip's own calendar (the reply-by day as get_invitation_preview reads it)
CREATE OR REPLACE FUNCTION public._places_closed(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((
    SELECT t.archived_at IS NOT NULL OR t.status::text = 'trip_completed' OR t.end_date < d.today
        OR (t.confirmation_enabled IS TRUE AND (t.status::text IN ('booked_awaiting_departure', 'trip_ongoing')
              OR coalesce(CASE WHEN (t.confirmation_deadline AT TIME ZONE 'UTC')::time = '00:00' THEN (t.confirmation_deadline AT TIME ZONE 'UTC')::date
                               ELSE (t.confirmation_deadline AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date END < d.today, false)))
      FROM public.trips t CROSS JOIN LATERAL (SELECT (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date AS today) d
     WHERE t.id = p_trip_id), false)
$$;
REVOKE ALL ON FUNCTION public._places_closed(uuid) FROM PUBLIC, anon, authenticated;

-- the person's own reply (auth.uid() is the person: an organiser writing it is somebody else)
CREATE OR REPLACE FUNCTION public.note_own_participation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() = NEW.user_id AND NEW.active THEN
    IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.trips t WHERE t.id = NEW.trip_id AND t.created_by = NEW.user_id) THEN
      PERFORM public._note_own_join(NEW.trip_id, NEW.user_id, 'made_trip');
    END IF;
    PERFORM public._note_own_join(NEW.trip_id, NEW.user_id, 'reply', NEW.confirmation_status::text);
  END IF;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.note_own_participation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_note_own_participation ON public.trip_participants;
CREATE TRIGGER zz_note_own_participation AFTER INSERT OR UPDATE OF confirmation_status ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.note_own_participation();

-- leaving, removal and deletion of the row end it, whoever does them (the system included)
CREATE OR REPLACE FUNCTION public.end_participation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NOT ((OLD.active AND NOT NEW.active) OR (OLD.left_at IS NULL AND NEW.left_at IS NOT NULL)) THEN
      RETURN NULL;
    END IF;
  END IF;
  UPDATE public.trip_joins j SET ended_at = now() WHERE j.trip_id = OLD.trip_id AND j.user_id = OLD.user_id AND j.ended_at IS NULL;
  DELETE FROM public.trip_late_places l WHERE l.trip_id = OLD.trip_id AND l.user_id = OLD.user_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.end_participation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_end_participation ON public.trip_participants;
CREATE TRIGGER zz_end_participation AFTER UPDATE OF active, left_at OR DELETE ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.end_participation();

-- who took their place themself after the trip closed (review 122, SHOULD-FIX 1)
CREATE OR REPLACE FUNCTION public.note_place()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_took boolean := TG_OP = 'INSERT';
  v_offered boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT NEW.active THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_took := NOT OLD.active OR (NEW.confirmation_status::text = 'confirmed' AND OLD.confirmation_status::text IS DISTINCT FROM 'confirmed');
    v_offered := coalesce(OLD.waitlist_offer_expires_at > now(), false);
  END IF;
  IF v_uid = NEW.user_id THEN
    IF NOT v_took THEN
      RETURN NULL;
    END IF;
    IF NOT v_offered AND public._places_closed(NEW.trip_id) THEN
      INSERT INTO public.trip_late_places (trip_id, user_id) VALUES (NEW.trip_id, NEW.user_id) ON CONFLICT DO NOTHING;
      RETURN NULL;
    END IF;
  END IF;
  -- taken while open, offered, or written by somebody who may write it (an organiser): a place
  DELETE FROM public.trip_late_places l WHERE l.trip_id = NEW.trip_id AND l.user_id = NEW.user_id;
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION public.note_place() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_note_place ON public.trip_participants;
CREATE TRIGGER zz_note_place AFTER INSERT OR UPDATE OF confirmation_status, active ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.note_place();

-- THE rule for a place on a trip
CREATE OR REPLACE FUNCTION public._has_place(p_trip_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants tp JOIN public.trips t ON t.id = tp.trip_id
     WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active IS TRUE
       AND (tp.role::text = 'organizer'
            OR ((t.confirmation_enabled IS NOT TRUE OR tp.confirmation_status::text = 'confirmed')
                AND NOT EXISTS (SELECT 1 FROM public.trip_late_places l WHERE l.trip_id = tp.trip_id AND l.user_id = tp.user_id))))
$$;
REVOKE ALL ON FUNCTION public._has_place(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- codes and booking files: the rule of 20261224110000, now "a place"
CREATE OR REPLACE FUNCTION public._can_read_trip_private(p_trip_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.is_active_user() AND public._has_place(p_trip_id, auth.uid())
$$;
REVOKE ALL ON FUNCTION public._can_read_trip_private(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._can_read_trip_private(uuid) TO authenticated, service_role;

-- who is going but has no place yet: the whole list for organisers, your own line for yourself
CREATE OR REPLACE FUNCTION public.get_unplaced_people(p_trip_id uuid)
RETURNS TABLE (user_id uuid)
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
  RETURN QUERY
    SELECT tp.user_id
      FROM public.trip_late_places l
      JOIN public.trip_participants tp ON tp.trip_id = l.trip_id AND tp.user_id = l.user_id AND tp.active
      JOIN public.trips t ON t.id = tp.trip_id
     WHERE l.trip_id = p_trip_id AND tp.role::text <> 'organizer' AND (t.confirmation_enabled IS NOT TRUE OR tp.confirmation_status::text = 'confirmed')
       AND (tp.user_id = auth.uid() OR coalesce(public.is_trip_organizer(p_trip_id, auth.uid()), false) OR coalesce(public.is_admin(auth.uid()), false));
END
$$;

CREATE OR REPLACE FUNCTION public.grant_trip_place(p_trip_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  -- an active organiser or a site admin
  PERFORM public._assert_active_manager(p_trip_id, auth.uid());
  IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active) THEN
    RAISE EXCEPTION 'That person is not on this trip' USING ERRCODE = 'P0002', HINT = 'not_on_trip';
  END IF;
  DELETE FROM public.trip_late_places l WHERE l.trip_id = p_trip_id AND l.user_id = p_user_id;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION public.get_unplaced_people(uuid), public.grant_trip_place(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unplaced_people(uuid), public.grant_trip_place(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The roads onto and off a trip
-- ---------------------------------------------------------------------------------------------------------------------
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
      PERFORM public._note_own_join(v_inv.trip_id, v_uid, 'invite_link');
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
  PERFORM public._note_own_join(v_inv.trip_id, v_uid, 'invite_link');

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
    -- using the invitation is the person's own action (20261224130000)
    PERFORM public._note_own_join(v_inv.trip_id, v_uid, 'invite_code');
  END IF;

  RETURN jsonb_build_object('invitation_id', v_inv.id, 'trip_id', v_inv.trip_id, 'replayed', v_replayed);
END
$$;
REVOKE ALL ON FUNCTION public.redeem_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;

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
        -- and they are on it by their own action: somebody I only added myself does not become addable elsewhere (review 122, M3)
        JOIN public.trip_joins j ON j.trip_id = theirs.trip_id AND j.user_id = theirs.user_id AND j.ended_at IS NULL
        WHERE mine.user_id = v_uid AND mine.active AND theirs.user_id = u.id AND theirs.active
      )
    )
  ORDER BY lower(coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.first_name), ''), 'zzz')), u.id;
END
$$;
REVOKE ALL ON FUNCTION public.list_addable_people(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_addable_people(uuid) TO authenticated, service_role;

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
  -- somebody who never chose to be on the trip is not held on it by money another person recorded against them (review 122, SHOULD-FIX 3)
  IF public._never_chose(p_trip_id, p_user_id) THEN
    RETURN v_out;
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
REVOKE ALL ON FUNCTION public._leave_blockers(uuid, uuid) FROM PUBLIC, anon, authenticated;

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

    -- a trip they never chose to be on and have LEFT (which they always may) holds nothing against them; while they are still on it the usual rules say what stands in the way
    CONTINUE WHEN public._never_chose(r.id, p_user) AND NOT EXISTS (SELECT 1 FROM public.trip_participants p WHERE p.trip_id = r.id AND p.user_id = p_user AND p.active);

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
REVOKE ALL ON FUNCTION public._account_blockers(uuid) FROM PUBLIC, anon, authenticated;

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
  -- taking YOURSELF off a trip you never chose to be on (review 122, SHOULD-FIX 3)
  IF auth.uid() = OLD.user_id AND public._never_chose(OLD.trip_id, OLD.user_id) THEN
    RETURN NEW;
  END IF;
  PERFORM public._assert_participant_removable(OLD.trip_id, OLD.user_id);
  RETURN NEW;
END
$$;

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
  WHERE tp.trip_id = ANY (p_trip_ids) AND NOT EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = tp.trip_id AND j.user_id = tp.user_id AND j.ended_at IS NULL)
$$;
REVOKE ALL ON FUNCTION public.emails_held_back(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emails_held_back(uuid[]) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Who reads what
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
    JOIN public.trip_joins j ON j.trip_id = them.trip_id AND j.user_id = them.user_id AND j.ended_at IS NULL
    WHERE me.user_id = auth.uid() AND me.active AND public._has_place(me.trip_id, me.user_id)))
$$;

-- The users row through a shared trip (the SELECT policy of users asks this): the viewer active on it. Somebody who has NOT joined that trip is visible through it only while one of its
-- organisers is still on a trip with them that they did join, or is a site admin (review 122, M3). Somebody who had joined and has left or been removed stays readable, so their name
-- stays on what they did; the last step (20261224190000) narrows that. plpgsql with the cheap question first: the policy runs for every row of users.
CREATE OR REPLACE FUNCTION public.shares_trip_with(p_other_user uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
BEGIN
  IF NOT public.is_active_user() THEN
    RETURN false;
  END IF;
  FOR r IN
    SELECT theirs.trip_id, EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = theirs.trip_id AND j.user_id = theirs.user_id) AS joined
      FROM public.trip_participants theirs
      JOIN public.trip_participants mine ON mine.trip_id = theirs.trip_id AND mine.user_id = auth.uid() AND mine.active
     WHERE theirs.user_id = p_other_user
     ORDER BY 2 DESC
  LOOP
    IF r.joined THEN
      RETURN true;
    END IF;
    IF EXISTS (SELECT 1 FROM public.trip_participants org
                WHERE org.trip_id = r.trip_id AND org.active AND org.role::text = 'organizer'
                  AND (public.is_admin(org.user_id) OR EXISTS (
                        SELECT 1 FROM public.trip_participants o2
                          JOIN public.trip_participants t2 ON t2.trip_id = o2.trip_id AND t2.user_id = p_other_user AND t2.active
                          JOIN public.trip_joins j2 ON j2.trip_id = t2.trip_id AND j2.user_id = t2.user_id AND j2.ended_at IS NULL
                         WHERE o2.user_id = org.user_id AND o2.active))) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END
$$;

-- names and pictures, nothing else, of everybody who has been on a trip, for the people on it now
CREATE OR REPLACE FUNCTION public.get_trip_people(p_trip_id uuid)
RETURNS TABLE (user_id uuid, full_name text, first_name text, last_name text, avatar_url text, avatar_data jsonb, on_trip boolean)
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
  IF NOT (coalesce(public.is_trip_participant(p_trip_id, auth.uid()), false) OR coalesce(public.is_admin(auth.uid()), false)) THEN
    RAISE EXCEPTION 'You are not on this trip.' USING ERRCODE = '42501', HINT = 'not_on_trip';
  END IF;
  RETURN QUERY
    SELECT u.id, u.full_name::text, u.first_name::text, u.last_name::text, u.avatar_url::text, u.avatar_data, tp.active
      FROM public.trip_participants tp
      JOIN public.users u ON u.id = tp.user_id
     WHERE tp.trip_id = p_trip_id
     ORDER BY u.id;
END
$$;
REVOKE ALL ON FUNCTION public.get_trip_people(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_people(uuid) TO authenticated, service_role;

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
      AND (u.id = auth.uid() OR EXISTS (SELECT 1 FROM public.trip_joins j WHERE j.trip_id = tp.trip_id AND j.user_id = tp.user_id AND j.ended_at IS NULL));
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
