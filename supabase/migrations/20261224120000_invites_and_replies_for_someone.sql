SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- The invitation says more, and an organiser can write down what they were told (package P16).
--
-- 1. get_invitation_preview (anyone holding the code, signed in or not) also answers dates_pending (last column: true while the trip's dates are not decided, so the join page
--    does not show the placeholder ones), and
--    now also answers places_left, is_full, reply_by and organizer_message, ONLY for a trip with
--    replies on (else all four are NULL). places_left = capacity - going - waitlisted (active people), never below 0; NULL without a limit. The total number of places is NOT given.
--    reply_by is a date on the trip's clock (the same rule as src/lib/time/replyBy.ts), NULL once that day has passed there. organizer_message is trips.confirmation_message, at most
--    500 characters, ONLY when an organiser has said so: trips.message_on_invite, false for every existing trip (review 115 section 4).
--    A deleted account's left-over sign-in is refused.
--    WHAT SOMEBODY WITH THE LINK CAN SEE, ALL OF IT: trip name, place, dates, the accent seed (the trip id, as before), the estimated cost and currency (as before), how many are
--    going (as before), the organiser's first name (as before), places left, whether it is full, the reply-by date and, if ticked, the organiser's message.
--    No other person's name, no email, no expense or balance, no code, no travel detail. The lock-out against guessing codes is unchanged (same calls, same order).
--    The return type changes, so the function is dropped and created in this one transaction. An app that does not know the new columns ignores them.
-- 2. set_reply_for(trip, person, status, note): an ACTIVE organiser (or site admin) records the reply somebody else gave them. confirmed / interested / declined only; the
--    capacity rule decides as for anybody (a full trip gives waitlist, the queue is not jumped, a live offer is taken).
--    AN ANSWER THE PERSON GAVE THEMSELF IS THEIRS (round 3 behaviour review, M1): trip_own_replies remembers it whatever later happens to the row (reset, removal, adding
--    back). set_reply_for writes only for somebody who has never answered, or over a reply an organiser wrote that the person has not answered since (hints they_said_yes,
--    they_said_no, they_answered). An organiser's direct table write of another answer, note or condition over it is refused the same way; clearing it back to "no reply"
--    (reset, the waitlist when replies are switched off) and removal stay allowed. Only the person ends it, by setting their own reply back to "no reply".
--    Recorded in trip_participants.reply_set_by / reply_set_at and in the activity log (rsvp_changed, actor = the organiser, metadata.for = the person). Nothing is emailed.
--    Security review 117: an organiser's direct table write of somebody else's reply is still allowed where the person has no answer of their own (old screens) but is marked as
--    written down by the organiser (S1); a note stays unless a new one is given (S2). The tick for the invitation message is its organiser's standing choice and is
--    cleared when anybody else changes the words; only an organiser ticks it or switches "Are you coming?" (S4, note 1).
-- 3. Only set_reply_for writes the two new columns: guard_participant_self_update refuses a direct change by ANY signed-in person, organisers and site admins included, BEFORE
--    its organiser bypass. They are cleared when the person answers themself, and whenever the reply or the membership changes any other way.
--
-- REPLACES, from their latest definitions (md5 of prosrc):
--   get_invitation_preview(text)     20261221090000_api_surface_hardening.sql   741ecde3f6dbf825a88f8ab6c4bfd6b6
--   guard_participant_self_update()  20261223110000_trip_lifecycle.sql          26ef7b658a537f3c950325b93599fadc
-- Does NOT need 20261223160000_money_lockdown; works before and after it.
-- ROLLBACK: supabase/rehearsal/20261224120000_invites_and_replies_for_someone_rollback.sql. RE-RUNNABLE.

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY['public.get_invitation_preview(text)', 'public.invitation_code_locked_out(text)', 'public.log_invitation_probe(text,boolean,text)',
    'public.guard_participant_self_update()', 'public.is_active_user()', 'public._assert_active_manager(uuid,uuid)', 'public._capacity_check(uuid,uuid,timestamptz)', 'public.enforce_capacity_limit()']) AS s
    WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'replies migration: these functions are missing, so this is not the expected database: %', v_missing;
  END IF;
  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES ('trips', 'capacity_limit'), ('trips', 'confirmation_enabled'), ('trips', 'confirmation_deadline'), ('trips', 'confirmation_message'),
      ('trips', 'time_zone'), ('trips', 'archived_at'), ('trip_participants', 'waitlist_offer_expires_at'), ('trip_participants', 'left_at'), ('activity_feed', 'metadata')) AS x(t, c)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'replies migration: these columns are missing (are the earlier migrations applied?): %', v_missing;
  END IF;
  -- first run only (afterwards the bodies are this file's): the two functions being replaced must be the ones this file was written from
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'trip_participants' AND column_name = 'reply_set_by') THEN
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_invitation_preview(text)'::regprocedure) <> '741ecde3f6dbf825a88f8ab6c4bfd6b6' THEN
      RAISE EXCEPTION 'replies migration: get_invitation_preview is not the version this file replaces; look at it before applying';
    END IF;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.guard_participant_self_update()'::regprocedure) <> '26ef7b658a537f3c950325b93599fadc' THEN
      RAISE EXCEPTION 'replies migration: guard_participant_self_update is not the version this file replaces; look at it before applying';
    END IF;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Who wrote the reply
-- ---------------------------------------------------------------------------------------------------------------------
-- the opt-in for showing the message to people who only hold the link. Every existing trip, and a new one until the box is ticked: no.
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS message_on_invite boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.trips.message_on_invite IS 'An organiser ticked "Show this on the invitation too": anybody holding the invite link may read confirmation_message.';

ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS reply_set_by uuid;
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS reply_set_at timestamptz;
COMMENT ON COLUMN public.trip_participants.reply_set_by IS 'The organiser who wrote this reply down for the person; NULL when the reply is the person''s own (or older than this). Written only by set_reply_for.';
COMMENT ON COLUMN public.trip_participants.reply_set_at IS 'When reply_set_by wrote it.';

CREATE OR REPLACE FUNCTION public.guard_participant_self_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- "who wrote this reply" comes FIRST, before anybody is let through: no signed-in person writes it, organisers and site admins included. set_reply_for sets the flag.
  IF v_uid IS NOT NULL AND coalesce(current_setting('app.reply_for', true), '') <> '1' THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.reply_set_by IS NOT NULL OR NEW.reply_set_at IS NOT NULL THEN
        RAISE EXCEPTION 'Who wrote a reply cannot be changed directly' USING ERRCODE = '42501', HINT = 'forbidden';
      END IF;
    ELSIF NEW.reply_set_by IS DISTINCT FROM OLD.reply_set_by OR NEW.reply_set_at IS DISTINCT FROM OLD.reply_set_at THEN
      RAISE EXCEPTION 'Who wrote a reply cannot be changed directly' USING ERRCODE = '42501', HINT = 'forbidden';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  -- from here: the rules of 20261223110000, unchanged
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

DROP TRIGGER IF EXISTS guard_participant_self_update ON public.trip_participants;
CREATE TRIGGER guard_participant_self_update
  BEFORE INSERT OR UPDATE OF active, waitlist_offer_expires_at, role, reply_set_by, reply_set_at ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_self_update();

-- The mark goes when the person answers themself (even with the same answer), and when the reply or membership changes by any other road (reset, removal, leaving, the queue).
-- It is SET when somebody else writes the person's reply or note straight into the table (review 117, S1: an organiser's direct write is allowed for old screens, but it is theirs, not the
-- person's). current_user tells such a direct write from the app's own functions, so this function is NOT security definer.
-- "zz_": it runs after every other BEFORE trigger, so it sees the reply the capacity rule actually stores, and after the guard above has seen what the caller asked for.
CREATE OR REPLACE FUNCTION public.clear_participant_reply_mark()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF coalesce(current_setting('app.reply_for', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF current_user = 'authenticated' AND v_uid IS DISTINCT FROM NEW.user_id AND coalesce(NEW.confirmation_status::text, 'pending') <> 'pending' THEN
      NEW.reply_set_by := v_uid;
      NEW.reply_set_at := now();
    END IF;
    RETURN NEW;
  END IF;
  IF current_user = 'authenticated' AND v_uid IS DISTINCT FROM OLD.user_id AND NEW.active AND OLD.active AND coalesce(NEW.confirmation_status::text, 'pending') <> 'pending'
     AND (NEW.confirmation_status IS DISTINCT FROM OLD.confirmation_status OR NEW.confirmation_note IS DISTINCT FROM OLD.confirmation_note
          OR NEW.conditional_type IS DISTINCT FROM OLD.conditional_type) THEN
    NEW.reply_set_by := v_uid;
    NEW.reply_set_at := now();
  ELSIF v_uid = OLD.user_id OR NEW.confirmation_status IS DISTINCT FROM OLD.confirmation_status OR NEW.active IS DISTINCT FROM OLD.active THEN
    NEW.reply_set_by := NULL;
    NEW.reply_set_at := NULL;
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS zz_clear_participant_reply_mark ON public.trip_participants;
CREATE TRIGGER zz_clear_participant_reply_mark
  BEFORE INSERT OR UPDATE OF confirmation_status, confirmation_note, conditional_type, active ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.clear_participant_reply_mark();

-- ---------------------------------------------------------------------------------------------------------------------
-- 1b. A person's own answer is remembered, and nobody else writes over it (round 3 behaviour review, M1)
-- ---------------------------------------------------------------------------------------------------------------------
-- The row alone cannot say it: a reset, a removal or somebody else's write changes what it holds. One line per trip and person, written only by the trigger below.
-- BACKFILL (first run only): every answer on a row now is taken as the person's own, because before this file nothing recorded who wrote it.
DO $$
BEGIN
  IF to_regclass('public.trip_own_replies') IS NULL THEN
    CREATE TABLE public.trip_own_replies (
      trip_id     uuid        NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
      user_id     uuid        NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
      status      text        NOT NULL,
      answered_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (trip_id, user_id)
    );
    INSERT INTO public.trip_own_replies (trip_id, user_id, status)
    SELECT p.trip_id, p.user_id, p.confirmation_status::text FROM public.trip_participants p
     WHERE (p.confirmation_status::text IN ('confirmed', 'interested', 'conditional', 'declined', 'waitlist') OR (p.confirmation_status::text = 'cancelled' AND p.left_at IS NOT NULL))
       AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.user_id);
  END IF;
END
$$;
ALTER TABLE public.trip_own_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_own_replies FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_own_replies TO service_role;
CREATE INDEX IF NOT EXISTS trip_own_replies_user_idx ON public.trip_own_replies (user_id);
COMMENT ON TABLE public.trip_own_replies IS 'The last reply a person gave THEMSELF on a trip. Nobody else may write over it. Written only by the database; no signed-in person reads or writes it.';
SELECT public.attach_deleted_account_guards();

-- p_own: what they said; p_now: what the row holds now (a reset leaves "no reply", and the words must not claim more than is shown)
CREATE OR REPLACE FUNCTION public._refuse_own_reply(p_own text, p_now text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_own = 'confirmed' AND p_now = 'confirmed' THEN
    RAISE EXCEPTION 'They said they are going themselves. Only they can change that.' USING ERRCODE = 'P0001', HINT = 'they_said_yes';
  ELSIF p_own = 'declined' AND p_now = 'declined' THEN
    RAISE EXCEPTION 'They said they are not going themselves. Ask them to change it.' USING ERRCODE = 'P0001', HINT = 'they_said_no';
  END IF;
  RAISE EXCEPTION 'They have answered this themselves before. Ask them to answer again.' USING ERRCODE = 'P0001', HINT = 'they_answered';
END
$$;
REVOKE ALL ON FUNCTION public._refuse_own_reply(text, text) FROM PUBLIC, anon, authenticated;

-- "zz_own": after the capacity rule (it sees what will be stored) and after zz_clear_participant_reply_mark. A system write (no sign-in) is not looked at.
CREATE OR REPLACE FUNCTION public.keep_own_reply()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_new text := coalesce(NEW.confirmation_status::text, 'pending');
  v_old text;
  v_own text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old := coalesce(OLD.confirmation_status::text, 'pending');
  END IF;

  IF v_uid = NEW.user_id THEN
    IF TG_OP = 'UPDATE' AND OLD.active IS NOT TRUE AND NEW.active IS TRUE THEN
      -- coming back by their own hand ends "I left", and only that
      DELETE FROM public.trip_own_replies r WHERE r.trip_id = NEW.trip_id AND r.user_id = NEW.user_id AND r.status = 'cancelled';
    ELSIF v_new = 'pending' THEN
      -- joining is not an answer; setting their own answer back to none ends it
      IF TG_OP = 'UPDATE' AND NEW.active THEN
        DELETE FROM public.trip_own_replies r WHERE r.trip_id = NEW.trip_id AND r.user_id = NEW.user_id;
      END IF;
    ELSE
      INSERT INTO public.trip_own_replies (trip_id, user_id, status) VALUES (NEW.trip_id, NEW.user_id, v_new)
      ON CONFLICT (trip_id, user_id) DO UPDATE SET status = excluded.status, answered_at = now();
    END IF;
    RETURN NEW;
  END IF;

  -- somebody else is writing
  SELECT r.status INTO v_own FROM public.trip_own_replies r WHERE r.trip_id = NEW.trip_id AND r.user_id = NEW.user_id;
  IF v_own IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_new NOT IN ('pending', 'cancelled') THEN
      PERFORM public._refuse_own_reply(v_own, 'pending');
    END IF;
  ELSIF (v_new <> v_old AND v_new NOT IN ('pending', 'cancelled'))
     OR (NEW.confirmation_note IS NOT NULL AND NEW.confirmation_note IS DISTINCT FROM OLD.confirmation_note)
     OR (NEW.conditional_type::text IS DISTINCT FROM OLD.conditional_type::text AND coalesce(NEW.conditional_type::text, 'none') <> 'none')
     OR (NEW.conditional_date IS NOT NULL AND NEW.conditional_date IS DISTINCT FROM OLD.conditional_date)
     OR (NEW.conditional_user_ids IS NOT NULL AND NEW.conditional_user_ids IS DISTINCT FROM OLD.conditional_user_ids) THEN
    PERFORM public._refuse_own_reply(v_own, v_old);
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.keep_own_reply() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_own_reply ON public.trip_participants;
CREATE TRIGGER zz_own_reply
  BEFORE INSERT OR UPDATE OF confirmation_status, confirmation_note, conditional_type, conditional_date, conditional_user_ids, active ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.keep_own_reply();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Writing down somebody else's reply
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_reply_for(p_trip_id uuid, p_user_id uuid, p_status text, p_note text DEFAULT NULL)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_part public.trip_participants%ROWTYPE;
  v_trip public.trips%ROWTYPE;
  v_old text;
  v_own text;
  v_new text;
  v_may boolean;
  v_prev text := coalesce(current_setting('app.reply_for', true), '');
BEGIN
  -- a deleted account's left-over sign-in (review 115, ruling a)
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  -- as everywhere in the app, an active organiser OR a site admin (on the trip or not); reply_set_by and the activity line record who wrote it
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF p_user_id IS NOT DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Answer for yourself with the buttons on the trip' USING ERRCODE = '22023', HINT = 'self';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('confirmed', 'interested', 'declined') THEN
    RAISE EXCEPTION 'A reply written down for somebody is going, not sure or not going' USING ERRCODE = '22023', HINT = 'bad_status';
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'The note can be at most 500 characters' USING ERRCODE = '22023', HINT = 'note_too_long';
  END IF;

  -- the person's row first, then the trip: the order their own answer takes them in (row, then trip in the capacity trigger), so the two cannot deadlock
  SELECT * INTO v_part FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That person is not on this trip' USING ERRCODE = 'P0002', HINT = 'not_on_trip';
  END IF;
  SELECT * INTO v_trip FROM public.trips t WHERE t.id = p_trip_id FOR NO KEY UPDATE;
  IF v_trip.confirmation_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'Replies are not switched on for this trip' USING ERRCODE = '22023', HINT = 'replies_off';
  END IF;
  IF v_trip.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'This trip is archived, so it can''t be changed. An organiser can unarchive it from the trip menu.' USING ERRCODE = 'P0001', HINT = 'archived';
  END IF;
  IF v_trip.status::text = 'trip_completed' OR v_trip.end_date < (now() AT TIME ZONE coalesce(v_trip.time_zone, 'Europe/London'))::date THEN
    RAISE EXCEPTION 'This trip is over' USING ERRCODE = 'P0001', HINT = 'trip_over';
  END IF;

  v_old := coalesce(v_part.confirmation_status::text, 'pending');
  -- an answer the person gave themself is theirs, whatever happened to the row since (and a reply on the row that nobody is recorded as having written is taken as theirs)
  SELECT r.status INTO v_own FROM public.trip_own_replies r WHERE r.trip_id = p_trip_id AND r.user_id = p_user_id;
  IF v_own IS NOT NULL OR (v_part.reply_set_by IS NULL AND v_old NOT IN ('pending', 'cancelled')) THEN
    IF p_status = v_old THEN
      RETURN v_old;   -- nothing would change
    END IF;
    PERFORM public._refuse_own_reply(coalesce(v_own, v_old), v_old);
  END IF;
  -- and a note they wrote stays unless a new one is given
  IF v_note IS NULL AND v_part.reply_set_by IS NULL THEN
    v_note := v_part.confirmation_note;
  END IF;

  v_new := p_status;
  IF p_status = 'confirmed' AND v_old = 'waitlist' THEN
    SELECT c.may_confirm INTO v_may FROM public._capacity_check(p_trip_id, p_user_id) c;
    IF NOT v_may THEN
      v_new := 'waitlist';
    END IF;
  END IF;
  -- nothing about the reply would change: their own answer stays theirs. A note on a reply that was already written down for them can still be corrected.
  IF v_new = v_old AND (v_part.reply_set_by IS NULL OR v_note IS NULL OR v_note IS NOT DISTINCT FROM v_part.confirmation_note) THEN
    RETURN v_old;
  END IF;

  PERFORM set_config('app.reply_for', '1', true);
  UPDATE public.trip_participants
  SET confirmation_status = v_new::public.confirmation_status, confirmation_note = v_note, conditional_type = 'none', conditional_date = NULL, conditional_user_ids = NULL,
      reply_set_by = v_uid, reply_set_at = now(), updated_at = now()
  WHERE trip_id = p_trip_id AND user_id = p_user_id
  RETURNING confirmation_status::text INTO v_new;
  PERFORM set_config('app.reply_for', v_prev, true);

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, 'rsvp_changed', jsonb_build_object('type', 'confirmation', 'id', p_user_id, 'label', v_new), jsonb_build_object('for', p_user_id));

  RETURN v_new;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2b. The tick is one organiser's standing choice (review 117, S4 and note 1)
-- ---------------------------------------------------------------------------------------------------------------------
--   * trips.message_on_invite_by records who ticked. Edits by that person show too (their choice, made under the box); when ANYBODY ELSE changes the words, the tick is cleared, so nothing
--     they wrote reaches link holders until they tick for themself. Old screens, which know nothing of the box, are covered.
--   * Only an active organiser (or site admin) ticks, and only one of them switches "Are you coming?" on or off: who may see codes and payment details follows from it, and the old policy
--     lets whoever once made the trip update it for ever.
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS message_on_invite_by uuid;
COMMENT ON COLUMN public.trips.message_on_invite_by IS 'Who ticked message_on_invite. Written only by the trigger guard_trip_invite_message.';

CREATE OR REPLACE FUNCTION public.guard_trip_invite_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_manager boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_manager := v_uid IS NULL OR v_uid = NEW.created_by;
    NEW.message_on_invite_by := CASE WHEN NEW.message_on_invite AND v_manager THEN v_uid END;
    NEW.message_on_invite := NEW.message_on_invite AND v_manager;
    RETURN NEW;
  END IF;
  v_manager := v_uid IS NULL OR coalesce(public.is_admin(v_uid), false) OR coalesce(public.is_trip_organizer(OLD.id, v_uid), false);
  IF NOT v_manager AND (NEW.confirmation_enabled IS DISTINCT FROM OLD.confirmation_enabled OR (NEW.message_on_invite AND NOT OLD.message_on_invite)) THEN
    RAISE EXCEPTION 'Only an organiser can change this.' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
  IF NOT NEW.message_on_invite THEN
    NEW.message_on_invite_by := NULL;
  ELSIF NOT OLD.message_on_invite THEN
    NEW.message_on_invite_by := v_uid;
  ELSIF NEW.confirmation_message IS DISTINCT FROM OLD.confirmation_message AND (v_uid IS NULL OR v_uid IS DISTINCT FROM OLD.message_on_invite_by) THEN
    NEW.message_on_invite := false;
    NEW.message_on_invite_by := NULL;
  ELSE
    NEW.message_on_invite_by := OLD.message_on_invite_by;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.guard_trip_invite_message() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_guard_trip_invite_message ON public.trips;
CREATE TRIGGER zz_guard_trip_invite_message BEFORE INSERT OR UPDATE OF confirmation_message, message_on_invite, message_on_invite_by, confirmation_enabled ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.guard_trip_invite_message();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The invitation preview
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_invitation_preview(text);
CREATE FUNCTION public.get_invitation_preview(p_code text)
 RETURNS TABLE(trip_name text, location text, start_date date, end_date date, accent_seed text, estimated_cost numeric, cost_currency text, confirmed_count integer, organizer_first_name text,
               places_left integer, is_full boolean, reply_by date, organizer_message text, dates_pending boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  -- a deleted account's left-over sign-in (review 115, ruling a)
  IF auth.uid() IS NOT NULL AND NOT public.is_active_user() THEN
    RAISE EXCEPTION 'This account has been deleted.' USING ERRCODE = '42501', HINT = 'account_deleted';
  END IF;
  IF public.invitation_code_locked_out(p_code) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.name,
    t.location,
    t.start_date,
    t.end_date,
    t.id::text,
    t.estimated_accommodation_cost::numeric,
    t.accommodation_cost_currency,
    n.going,
    COALESCE(u.first_name, split_part(u.full_name, ' ', 1)),
    CASE WHEN t.confirmation_enabled AND t.capacity_limit > 0 THEN greatest(t.capacity_limit - n.going - n.waiting, 0) END,
    CASE WHEN t.confirmation_enabled THEN coalesce(t.capacity_limit > 0 AND t.capacity_limit - n.going - n.waiting <= 0, false) END,
    -- the end of a calendar day on the trip's clock; an old value of exactly 00:00 UTC is that UTC date
    CASE WHEN t.confirmation_enabled AND r.day >= (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date THEN r.day END,
    -- not once the trip is archived or over
    CASE WHEN t.confirmation_enabled AND t.message_on_invite AND t.archived_at IS NULL AND t.end_date >= (now() AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date
         THEN nullif(btrim(left(t.confirmation_message, 500)), '') END,
    -- the dates are still being chosen (the app's parseDatesPending: only a true true counts)
    coalesce(t.chase_settings -> 'dates_pending' = 'true'::jsonb, false)
  FROM public.invitations i
  JOIN public.trips t ON t.id = i.trip_id
  LEFT JOIN public.users u ON u.id = t.created_by
  CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE tp.confirmation_status = 'confirmed')::int AS going, count(*) FILTER (WHERE tp.confirmation_status = 'waitlist')::int AS waiting
    FROM public.trip_participants tp
    WHERE tp.trip_id = t.id AND tp.active
  ) n
  CROSS JOIN LATERAL (
    SELECT CASE WHEN (t.confirmation_deadline AT TIME ZONE 'UTC')::time = '00:00' THEN (t.confirmation_deadline AT TIME ZONE 'UTC')::date
                ELSE (t.confirmation_deadline AT TIME ZONE coalesce(t.time_zone, 'Europe/London'))::date END AS day
  ) r
  WHERE i.code = upper(p_code)
    AND i.used_by IS NULL
    AND (i.expires_at IS NULL OR i.expires_at > now())
    AND i.trip_id IS NOT NULL;

  IF NOT FOUND THEN
    PERFORM public.log_invitation_probe(p_code, false, 'get_invitation_preview');
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Grants
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_invitation_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invitation_preview(text) TO anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.set_reply_for(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_reply_for(uuid, uuid, text, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_participant_self_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_participant_reply_mark() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
