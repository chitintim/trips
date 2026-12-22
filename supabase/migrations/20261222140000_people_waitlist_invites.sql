SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- People, places and invitations (package W4-A): one database rule for "who gets a place", real waitlist order, organiser invite links, roles and removal.
--
-- WHAT THIS CHANGES, IN PLAIN WORDS
--   1. THE LAST PLACE (PPL-4). The capacity trigger used to count everyone marked "confirmed" (removed people included), took no lock, and knew nothing of the waitlist, so two people tapping "I'm in" for the
--      last place in the same second could both get it, and a place held for the waitlist could be taken by anyone. enforce_capacity_limit now:
--        * locks the trip row (FOR NO KEY UPDATE: it does not clash with the foreign-key locks other writers take) so the decision is made one person at a time;
--        * counts only ACTIVE people who are "confirmed" (removed people never count);
--        * lets a person be confirmed only if they are within the free places in queue order: people holding a live offer come first, then the waitlist in the order they joined it, then everyone else.
--          For someone who is not on the waitlist that is simply "capacity - going - waitlisted > 0" (the rule the app already showed: a freed place goes to the waitlist first);
--        * otherwise puts them on the waitlist (as before, with the same automatic note).
--      The rule is also written out in src/features/people/lib/capacityRule.ts, and both copies are tested against the same cases (src/features/people/lib/capacityRuleCases.json).
--   2. WAITLIST ORDER (PPL-3). New trip_participants.waitlisted_at: set when someone joins the waitlist, cleared when they leave it. Existing waitlisted people are backfilled from updated_at (the nearest thing
--      the old rows have). New trip_participants.waitlist_offer_lapsed_at remembers an offer that ran out unclaimed, so the next offer goes to someone who has not had one yet (the queue cycles).
--      A plain member cannot write either column (only organisers, admins and the system).
--   3. OFFERS (PPL-6). offer_waitlist_place(trip, person) is the one way an organiser offers a place: organiser or admin only, only to someone on the waitlist, only when a place is really free (not already
--      promised to another live offer), 48 hours. It writes the offer; the hourly engine (package W4-B) emails any live offer that has no email yet, so a hand-made offer is told like an automatic one.
--      withdraw_waitlist_offer takes it back. next_waitlist_candidate(trip) and lapse_expired_waitlist_offers(trip) are for the engine (service role): who is next, and clearing offers that ran out.
--   4. REMOVAL AND RE-ADDING (PPL-15, PPL-17). Removing someone also marks their reply "cancelled" and clears their waitlist and offer state. Adding them back starts a fresh reply (no reply yet). Nobody can leave
--      a trip without an organiser: demoting, removing or deleting the last active organiser is refused (hint last_organiser). Deleting participant rows is no longer open to signed-in people at all (the app
--      never does it; removing sets active = false); the delete guard from the API-surface migration stays for the system.
--   5. ROLES (PPL-9). set_participant_role(trip, person, role): organiser or admin, with the last-organiser rule above.
--   6. WHO CAN BE ADDED (PPL-9). list_addable_people(trip) lists, by name only (no email), the people the organiser shares another trip with (a site admin sees everyone) who are not on this trip.
--      add_trip_participant(trip, person) adds one of them (or brings back someone who was removed). The old direct insert still works for old browser tabs.
--   7. INVITE LINKS (PPL-1). create_trip_invitation(trip, max uses, days): organiser or admin; one link, many people (default up to 30 people, 14 days), up to 20 live links per trip.
--      revoke_invitation(id): switches it off at once. list_trip_invitations(trip): the trip's links with who made them and how many people used them (the site admin keeps seeing every invitation in the
--      admin list). join_trip_via_link(code, user): the signed-in person (or, for the sign-up function, the service role naming the new account) joins as a participant with "no reply yet"; once only per person,
--      never for someone an organiser removed, never past the use limit. A link is an ordinary invitations row with multi_use = true, used_by stays empty so every existing check
--      (validate_invitation_code, get_invitation_preview, the sign-up page) keeps treating it as a valid code until it expires, is revoked or is used up (both then end its life by setting expires_at).
--      A trigger stops the OLD single-use calls (mark_invitation_used / assign_user_to_trip) from burning a multi-use link.
--   7a. WHO MAY MANAGE. All the functions above need an ACTIVE organiser of the trip or a site admin (_assert_active_manager). The older helper assert_can_manage_trip also lets the trip's creator
--      in after they were removed or stepped down; it is left as it is for the functions that already use it, but nothing here does.
--   7b. LINKS BELONG TO THE PERSON WHO MADE THEM. When someone is removed from a trip or stops being an organiser, the invite links they made for it are switched off (they hold the code and could
--      pass it to a second account). Other organisers' links keep working. A site admin's links are not touched: an admin can manage every trip without being on it.
--
--   8. WHO COUNTS. get_confirmed_count now counts only active people, like the trigger and the screens.
--
-- WHAT IT DOES NOT TOUCH: policies, the single-use admin invitation flow (package W2-E makes accepting one atomic), function bodies not named above. Old browser tabs keep working: their status updates and
--   their direct "add participant" upserts go through the same triggers; they simply cannot jump the queue or take a held place any more.
--
-- DEPENDS ON: the API-surface migration 20261221090000 (is_trip_organizer / is_trip_participant answer for ACTIVE people only; guard_participant_self_update / guard_participant_delete exist).
--   Needs 20261222090000_atomic_creates.sql first (redeem_invitation is replaced here). Function objects named here are new, except enforce_capacity_limit (same name,
--   same trigger) and redeem_invitation.
--
-- ROLLBACK: supabase/rehearsal/20261222140000_people_rollback.sql (puts the old capacity trigger body back, drops the new triggers and functions; the new columns and the invite rows stay, harmless).
-- RE-RUNNABLE: CREATE OR REPLACE / IF NOT EXISTS / DROP ... IF EXISTS only. Safe to paste inside begin; ... commit;.

-- ---------------------------------------------------------------------------------------------------------------------
-- Pre-flight: fail LOUDLY if the live state is not what this migration was written for
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(t, ', ') INTO v_missing FROM unnest(ARRAY['trips', 'users', 'trip_participants', 'invitations', 'activity_feed']) AS t WHERE to_regclass('public.' || t) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'people migration: these tables are missing, so this is not the expected database: %', v_missing;
  END IF;

  SELECT string_agg(x.t || '.' || x.c, ', ') INTO v_missing FROM (VALUES
      ('trips', 'id', 'uuid'), ('trips', 'created_by', 'uuid'), ('trips', 'capacity_limit', 'integer'), ('trips', 'confirmation_enabled', 'boolean'),
      ('trip_participants', 'trip_id', 'uuid'), ('trip_participants', 'user_id', 'uuid'), ('trip_participants', 'active', 'boolean'), ('trip_participants', 'role', NULL),
      ('trip_participants', 'confirmation_status', NULL), ('trip_participants', 'confirmed_at', 'timestamp with time zone'), ('trip_participants', 'confirmation_note', 'text'),
      ('trip_participants', 'conditional_type', NULL), ('trip_participants', 'conditional_date', 'date'), ('trip_participants', 'conditional_user_ids', 'ARRAY'),
      ('trip_participants', 'waitlist_offer_expires_at', 'timestamp with time zone'), ('trip_participants', 'created_at', 'timestamp with time zone'), ('trip_participants', 'updated_at', 'timestamp with time zone'),
      ('users', 'id', 'uuid'), ('users', 'full_name', 'text'), ('users', 'first_name', 'text'), ('users', 'last_name', 'text'), ('users', 'avatar_url', 'text'), ('users', 'avatar_data', 'jsonb'),
      ('invitations', 'id', 'uuid'), ('invitations', 'code', 'text'), ('invitations', 'trip_id', 'uuid'), ('invitations', 'created_by', 'uuid'), ('invitations', 'max_uses', 'integer'),
      ('invitations', 'current_uses', 'integer'), ('invitations', 'expires_at', 'timestamp with time zone'), ('invitations', 'used_by', 'uuid'), ('invitations', 'used_at', 'timestamp with time zone'),
      ('invitations', 'status', NULL), ('activity_feed', 'trip_id', 'uuid'), ('activity_feed', 'actor', 'uuid'), ('activity_feed', 'verb', 'text'), ('activity_feed', 'entity', 'jsonb'), ('activity_feed', 'metadata', 'jsonb')) AS x(t, c, ty)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = x.t AND k.column_name = x.c AND (x.ty IS NULL OR k.data_type = x.ty));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'people migration: expected columns are missing or have another type: %', v_missing;
  END IF;

  -- the functions this migration relies on, with the signatures it was written against
  SELECT string_agg(s, ', ') INTO v_missing FROM unnest(ARRAY[
      'public.is_admin(uuid)', 'public.is_trip_organizer(uuid,uuid)', 'public.is_trip_participant(uuid,uuid)', 'public.assert_can_manage_trip(uuid,uuid)', 'public.generate_invitation_code()',
      'public.invitation_code_locked_out(text)', 'public.log_invitation_probe(text,boolean,text)', 'public.guard_participant_self_update()', 'public.guard_participant_delete()',
      'public.enforce_capacity_limit()', 'public.get_confirmed_count(uuid)', 'public.redeem_invitation(text)']) AS s WHERE to_regprocedure(s) IS NULL;
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'people migration: these functions are missing (is the API-surface migration 20261221090000 applied?): %', v_missing;
  END IF;

  -- the helper must already answer for ACTIVE people only (the API-surface migration did that)
  IF pg_get_functiondef('public.is_trip_organizer(uuid,uuid)'::regprocedure) !~* 'active' THEN
    RAISE EXCEPTION 'people migration: is_trip_organizer does not look at "active" yet; apply 20261221090000_api_surface_hardening.sql first';
  END IF;

  -- the capacity trigger must be the one this migration replaces
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.trip_participants'::regclass AND t.tgname = 'trigger_enforce_capacity' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'people migration: trigger trigger_enforce_capacity is missing on trip_participants';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Columns and tables
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS waitlisted_at timestamptz;
ALTER TABLE public.trip_participants ADD COLUMN IF NOT EXISTS waitlist_offer_lapsed_at timestamptz;
COMMENT ON COLUMN public.trip_participants.waitlisted_at IS 'When this person joined the waitlist; NULL while they are not on it. The queue is ordered by this. Set and cleared by enforce_capacity_limit.';
COMMENT ON COLUMN public.trip_participants.waitlist_offer_lapsed_at IS 'When a place offered to this person ran out unclaimed. The next offer goes to someone who has not had one first. Cleared when they leave the waitlist.';

ALTER TABLE public.invitations ADD COLUMN IF NOT EXISTS multi_use boolean NOT NULL DEFAULT false;
ALTER TABLE public.invitations ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
ALTER TABLE public.invitations ADD COLUMN IF NOT EXISTS revoked_by uuid;
COMMENT ON COLUMN public.invitations.multi_use IS 'true = a trip invite link made by an organiser: many people, used_by stays empty, current_uses counts them. false = the single-use admin code.';

CREATE TABLE IF NOT EXISTS public.invitation_redemptions (
  invitation_id uuid NOT NULL REFERENCES public.invitations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  trip_id uuid,
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invitation_id, user_id)
);
ALTER TABLE public.invitation_redemptions ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.invitation_redemptions IS 'Who joined a trip through a multi-use invite link, once each. Written by join_trip_via_link; no direct access (no policies).';

-- Backfill: people already on a waitlist get a joined-the-waitlist time from their last update (the old rows have nothing closer). Only fills empty values, so re-running changes nothing.
UPDATE public.trip_participants SET waitlisted_at = coalesce(updated_at, created_at, now())
WHERE confirmation_status = 'waitlist' AND waitlisted_at IS NULL;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The one capacity rule
-- ---------------------------------------------------------------------------------------------------------------------
-- For one person on one trip: how many places are there, how many people are going (not counting them), how many people on the waitlist stand ahead of them, and may they be confirmed now.
-- "Ahead" = people holding a live (unexpired) offer first, then the waitlist in the order people joined it (ties by id). Someone who is not on the waitlist stands behind the whole waitlist.
-- No capacity (NULL or 0), or RSVP tracking off: nothing is limited. Internal: the trigger calls it. The caller must already hold the trip lock if the answer is to be acted on.
-- Deliberately VOLATILE (not STABLE): a STABLE function reads with the snapshot of the statement that called it, which was taken BEFORE the caller waited for the trip lock, so it could miss the person who just got the last place.
CREATE OR REPLACE FUNCTION public._capacity_check(p_trip_id uuid, p_user_id uuid, p_now timestamptz DEFAULT now())
 RETURNS TABLE(capacity integer, going integer, ahead integer, may_confirm boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_cap integer;
  v_enabled boolean;
  v_going integer;
  v_ahead integer;
  v_on boolean;
  v_live boolean;
  v_at timestamptz;
BEGIN
  SELECT t.capacity_limit, coalesce(t.confirmation_enabled, false) INTO v_cap, v_enabled FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT FOUND OR NOT v_enabled OR v_cap IS NULL OR v_cap <= 0 THEN
    RETURN QUERY SELECT NULL::integer, 0, 0, true;
    RETURN;
  END IF;

  SELECT count(*)::integer INTO v_going FROM public.trip_participants tp
  WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'confirmed' AND tp.user_id <> p_user_id;

  SELECT (tp.active AND tp.confirmation_status = 'waitlist'),
         (tp.waitlist_offer_expires_at IS NOT NULL AND tp.waitlist_offer_expires_at > p_now),
         coalesce(tp.waitlisted_at, tp.updated_at, tp.created_at, 'epoch'::timestamptz)
    INTO v_on, v_live, v_at
  FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id;

  IF coalesce(v_on, false) THEN
    SELECT count(*)::integer INTO v_ahead FROM public.trip_participants q
    WHERE q.trip_id = p_trip_id AND q.active AND q.confirmation_status = 'waitlist' AND q.user_id <> p_user_id
      AND (
        ((q.waitlist_offer_expires_at IS NOT NULL AND q.waitlist_offer_expires_at > p_now) AND NOT v_live)
        OR (((q.waitlist_offer_expires_at IS NOT NULL AND q.waitlist_offer_expires_at > p_now) = v_live)
            AND (coalesce(q.waitlisted_at, q.updated_at, q.created_at, 'epoch'::timestamptz), q.user_id) < (v_at, p_user_id))
      );
  ELSE
    SELECT count(*)::integer INTO v_ahead FROM public.trip_participants q
    WHERE q.trip_id = p_trip_id AND q.active AND q.confirmation_status = 'waitlist' AND q.user_id <> p_user_id;
  END IF;

  RETURN QUERY SELECT v_cap, v_going, v_ahead, (v_ahead < v_cap - v_going);
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The capacity trigger (replaces the old one; same name, same trigger)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_capacity_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_ins boolean := (TG_OP = 'INSERT');
  v_enabled boolean;
  v_cap integer;
  v_chk record;
  v_was_waiting boolean := false;
BEGIN
  IF NOT v_ins THEN
    v_was_waiting := (OLD.confirmation_status = 'waitlist');

    -- Removed from the trip: the reply becomes "cancelled" (a clean "declined" stays as it is) and no place, queue spot or offer is kept.
    IF OLD.active IS TRUE AND NEW.active IS NOT TRUE THEN
      IF NEW.confirmation_status IS NULL OR NEW.confirmation_status::text IN ('confirmed', 'waitlist', 'interested', 'conditional', 'pending') THEN
        NEW.confirmation_status := 'cancelled';
      END IF;
      NEW.confirmed_at := NULL;
      NEW.waitlisted_at := NULL;
      NEW.waitlist_offer_expires_at := NULL;
      NEW.waitlist_offer_lapsed_at := NULL;
      RETURN NEW;
    END IF;

    -- Added back after being removed: a fresh start. The old reply, offer and place are not restored.
    IF OLD.active IS NOT TRUE AND NEW.active IS TRUE THEN
      NEW.confirmation_status := 'pending';
      NEW.confirmation_note := NULL;
      NEW.conditional_type := 'none';
      NEW.conditional_date := NULL;
      NEW.conditional_user_ids := NULL;
      NEW.confirmed_at := NULL;
      NEW.waitlisted_at := NULL;
      NEW.waitlist_offer_expires_at := NULL;
      NEW.waitlist_offer_lapsed_at := NULL;
      RETURN NEW;
    END IF;

    IF NEW.confirmation_status IS NOT DISTINCT FROM OLD.confirmation_status THEN
      RETURN NEW;   -- nothing about the reply changed
    END IF;
  END IF;

  IF NEW.confirmation_status = 'confirmed' THEN
    -- One decision at a time per trip: FOR NO KEY UPDATE queues the second person behind the first without clashing with the foreign-key locks other writers hold.
    SELECT t.confirmation_enabled, t.capacity_limit INTO v_enabled, v_cap FROM public.trips t WHERE t.id = NEW.trip_id FOR NO KEY UPDATE;
    IF coalesce(v_enabled, false) AND v_cap IS NOT NULL AND v_cap > 0 AND NEW.active IS NOT FALSE THEN
      SELECT * INTO v_chk FROM public._capacity_check(NEW.trip_id, NEW.user_id);
      IF NOT v_chk.may_confirm THEN
        NEW.confirmation_status := 'waitlist';
        NEW.confirmed_at := NULL;
        IF NEW.confirmation_note IS NULL OR NEW.confirmation_note = '' THEN
          NEW.confirmation_note := 'Automatically moved to waitlist - trip at capacity';
        END IF;
        -- keep their place in the queue if they were already in it (clock_timestamp, not now(): two people in one transaction still queue in the order they asked)
        NEW.waitlisted_at := CASE WHEN v_was_waiting THEN coalesce(OLD.waitlisted_at, clock_timestamp()) ELSE clock_timestamp() END;
        IF NOT v_was_waiting THEN
          NEW.waitlist_offer_expires_at := NULL;
          NEW.waitlist_offer_lapsed_at := NULL;
        END IF;
        RETURN NEW;
      END IF;
    END IF;
    NEW.confirmed_at := now();
    NEW.waitlisted_at := NULL;
    NEW.waitlist_offer_expires_at := NULL;
    NEW.waitlist_offer_lapsed_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.confirmation_status = 'waitlist' THEN
    NEW.confirmed_at := NULL;
    NEW.waitlisted_at := CASE WHEN v_was_waiting THEN coalesce(OLD.waitlisted_at, NEW.waitlisted_at, clock_timestamp()) ELSE coalesce(NEW.waitlisted_at, clock_timestamp()) END;
    RETURN NEW;
  END IF;

  -- any other answer: leaving the waitlist clears the queue spot and any offer, and a place that was held is let go
  NEW.confirmed_at := NULL;
  NEW.waitlisted_at := NULL;
  NEW.waitlist_offer_expires_at := NULL;
  NEW.waitlist_offer_lapsed_at := NULL;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trigger_enforce_capacity ON public.trip_participants;
CREATE TRIGGER trigger_enforce_capacity
  BEFORE INSERT OR UPDATE OF confirmation_status, active ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_capacity_limit();

-- A plain member cannot write the two waitlist columns (they would let someone jump the queue). Organisers, site admins and the system can.
CREATE OR REPLACE FUNCTION public.guard_participant_waitlist_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce(public.is_admin(v_uid), false) OR coalesce(public.is_trip_organizer(OLD.trip_id, v_uid), false) THEN
    RETURN NEW;
  END IF;
  IF NEW.waitlisted_at IS DISTINCT FROM OLD.waitlisted_at OR NEW.waitlist_offer_lapsed_at IS DISTINCT FROM OLD.waitlist_offer_lapsed_at THEN
    RAISE EXCEPTION 'Only an organiser can change the waitlist order' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS guard_participant_waitlist_columns ON public.trip_participants;
CREATE TRIGGER guard_participant_waitlist_columns
  BEFORE UPDATE OF waitlisted_at, waitlist_offer_lapsed_at ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_participant_waitlist_columns();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Last organiser (updates, removal, deleting the row)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_last_organiser()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;   -- the system (service role, SQL editor, cron) is not blocked
  END IF;
  IF NOT (OLD.role::text = 'organizer' AND OLD.active IS TRUE) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.role::text = 'organizer' AND NEW.active IS TRUE THEN
    RETURN NEW;
  END IF;
  -- the whole trip or the account is going away: nothing to protect
  IF TG_OP = 'DELETE' AND (NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = OLD.trip_id) OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = OLD.user_id)) THEN
    RETURN OLD;
  END IF;
  -- serialise with anyone else changing this trip's organisers, then look
  PERFORM 1 FROM public.trips t WHERE t.id = OLD.trip_id FOR NO KEY UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.trip_participants o
    WHERE o.trip_id = OLD.trip_id AND o.user_id <> OLD.user_id AND o.role::text = 'organizer' AND o.active
  ) THEN
    RAISE EXCEPTION 'A trip needs at least one organiser. Make someone else an organiser first.' USING ERRCODE = '23514', HINT = 'last_organiser';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;

DROP TRIGGER IF EXISTS guard_last_organiser ON public.trip_participants;
CREATE TRIGGER guard_last_organiser
  BEFORE UPDATE OF role, active ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_organiser();
DROP TRIGGER IF EXISTS guard_last_organiser_delete ON public.trip_participants;
CREATE TRIGGER guard_last_organiser_delete
  BEFORE DELETE ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.guard_last_organiser();

-- Nobody signed in deletes participant rows (the app removes people by setting active = false; the system and the cascade from a deleted trip or account are not affected by this grant).
REVOKE DELETE ON public.trip_participants FROM authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4b. Who may manage people and links, and what happens to a former organiser's links
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._assert_active_manager(p_trip_id uuid, p_uid uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT (coalesce(public.is_admin(p_uid), false) OR coalesce(public.is_trip_organizer(p_trip_id, p_uid), false)) THEN
    RAISE EXCEPTION 'Only trip organizers and admins can do this' USING ERRCODE = '42501', HINT = 'not_organizer';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.revoke_links_of_former_organiser()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT coalesce(public.is_admin(OLD.user_id), false) THEN
    UPDATE public.invitations
    SET revoked_at = now(), revoked_by = coalesce(auth.uid(), OLD.user_id), expires_at = now() - interval '1 second', status = 'expired'::public.invitation_status
    WHERE trip_id = OLD.trip_id AND created_by = OLD.user_id AND multi_use AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now());
  END IF;
  RETURN NULL;
END
$$;

DROP TRIGGER IF EXISTS revoke_links_of_former_organiser ON public.trip_participants;
CREATE TRIGGER revoke_links_of_former_organiser
  AFTER UPDATE OF role, active ON public.trip_participants
  FOR EACH ROW
  WHEN (OLD.active IS TRUE AND (NEW.active IS NOT TRUE OR (OLD.role = 'organizer'::public.participant_role AND NEW.role IS DISTINCT FROM OLD.role)))
  EXECUTE FUNCTION public.revoke_links_of_former_organiser();

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Offers and the queue
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.offer_waitlist_place(p_trip_id uuid, p_user_id uuid, p_hours integer DEFAULT 48)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_cap integer;
  v_enabled boolean;
  v_going integer;
  v_held integer;
  v_status text;
  v_expires timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > 168 THEN
    RAISE EXCEPTION 'An offer can last between 1 hour and 7 days' USING ERRCODE = '22023', HINT = 'bad_hours';
  END IF;

  -- the person's row first, then the trip: the same order a self-confirmation takes them in (row, then trip in the capacity trigger), so the two cannot deadlock
  PERFORM 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id FOR NO KEY UPDATE;
  SELECT t.confirmation_enabled, t.capacity_limit INTO v_enabled, v_cap FROM public.trips t WHERE t.id = p_trip_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF NOT coalesce(v_enabled, false) OR v_cap IS NULL OR v_cap <= 0 THEN
    RAISE EXCEPTION 'This trip has no limit on places, so there is no waitlist to offer from' USING ERRCODE = '22023', HINT = 'no_capacity';
  END IF;

  SELECT tp.confirmation_status::text INTO v_status FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active;
  IF v_status IS DISTINCT FROM 'waitlist' THEN
    RAISE EXCEPTION 'That person is not on the waitlist' USING ERRCODE = '22023', HINT = 'not_waitlisted';
  END IF;

  SELECT count(*)::integer INTO v_going FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'confirmed';
  SELECT count(*)::integer INTO v_held FROM public.trip_participants tp
  WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'waitlist' AND tp.user_id <> p_user_id
    AND tp.waitlist_offer_expires_at IS NOT NULL AND tp.waitlist_offer_expires_at > now();
  IF v_going + v_held >= v_cap THEN
    RAISE EXCEPTION 'No place is free yet, so there is nothing to offer' USING ERRCODE = '22023', HINT = 'no_free_place';
  END IF;

  v_expires := now() + make_interval(hours => p_hours);
  UPDATE public.trip_participants
  SET waitlist_offer_expires_at = v_expires, waitlist_offer_lapsed_at = NULL, updated_at = now()
  WHERE trip_id = p_trip_id AND user_id = p_user_id;

  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, 'waitlist_offered', jsonb_build_object('type', 'participant', 'id', p_user_id, 'label', 'waitlist place'),
          jsonb_build_object('user_id', p_user_id, 'expires_at', v_expires));

  RETURN jsonb_build_object('user_id', p_user_id, 'expires_at', v_expires);
END
$$;

CREATE OR REPLACE FUNCTION public.withdraw_waitlist_offer(p_trip_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  UPDATE public.trip_participants SET waitlist_offer_expires_at = NULL, updated_at = now()
  WHERE trip_id = p_trip_id AND user_id = p_user_id AND confirmation_status = 'waitlist';
END
$$;

-- For the engine (service role): clear offers that ran out, remembering when. Returns how many. One trip, or all trips when p_trip_id is null.
CREATE OR REPLACE FUNCTION public.lapse_expired_waitlist_offers(p_trip_id uuid DEFAULT NULL, p_now timestamptz DEFAULT now())
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_n integer;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Only the system can do this' USING ERRCODE = '42501', HINT = 'forbidden';
  END IF;
  UPDATE public.trip_participants
  SET waitlist_offer_lapsed_at = waitlist_offer_expires_at, waitlist_offer_expires_at = NULL
  WHERE confirmation_status = 'waitlist' AND waitlist_offer_expires_at IS NOT NULL AND waitlist_offer_expires_at <= p_now
    AND (p_trip_id IS NULL OR trip_id = p_trip_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;

-- For the engine (service role) and organisers: who should be offered the next free place, or NULL (no free place, nobody waiting, or everyone already holds a live offer).
-- Order: people whose last offer did not run out first, then the order they joined the waitlist; someone whose offer ran out waits until everyone else has had one.
CREATE OR REPLACE FUNCTION public.next_waitlist_candidate(p_trip_id uuid, p_now timestamptz DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_cap integer;
  v_enabled boolean;
  v_going integer;
  v_held integer;
  v_next uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.role() IS DISTINCT FROM 'service_role' THEN
    PERFORM public._assert_active_manager(p_trip_id, auth.uid());
  END IF;
  SELECT t.confirmation_enabled, t.capacity_limit INTO v_enabled, v_cap FROM public.trips t WHERE t.id = p_trip_id;
  IF NOT coalesce(v_enabled, false) OR v_cap IS NULL OR v_cap <= 0 THEN
    RETURN NULL;
  END IF;
  SELECT count(*)::integer INTO v_going FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'confirmed';
  SELECT count(*)::integer INTO v_held FROM public.trip_participants tp
  WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'waitlist' AND tp.waitlist_offer_expires_at IS NOT NULL AND tp.waitlist_offer_expires_at > p_now;
  IF v_going + v_held >= v_cap THEN
    RETURN NULL;
  END IF;
  SELECT tp.user_id INTO v_next FROM public.trip_participants tp
  WHERE tp.trip_id = p_trip_id AND tp.active AND tp.confirmation_status = 'waitlist'
    AND (tp.waitlist_offer_expires_at IS NULL OR tp.waitlist_offer_expires_at <= p_now)
  ORDER BY (tp.waitlist_offer_lapsed_at IS NOT NULL), coalesce(tp.waitlisted_at, tp.updated_at, tp.created_at), tp.user_id
  LIMIT 1;
  RETURN v_next;
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Roles, and adding people who already have an account
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_participant_role(p_trip_id uuid, p_user_id uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF p_role IS NULL OR p_role NOT IN ('organizer', 'participant') THEN
    RAISE EXCEPTION 'A role is either organiser or participant' USING ERRCODE = '22023', HINT = 'bad_role';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.trip_participants tp WHERE tp.trip_id = p_trip_id AND tp.user_id = p_user_id AND tp.active) THEN
    RAISE EXCEPTION 'That person is not on this trip' USING ERRCODE = 'P0002', HINT = 'not_on_trip';
  END IF;
  UPDATE public.trip_participants SET role = p_role::public.participant_role, updated_at = now()
  WHERE trip_id = p_trip_id AND user_id = p_user_id AND role::text IS DISTINCT FROM p_role;
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, 'role_changed', jsonb_build_object('type', 'participant', 'id', p_user_id, 'label', p_role), jsonb_build_object('user_id', p_user_id, 'role', p_role));
END
$$;

-- People an organiser may add: not already active on this trip, and either someone they share another trip with or (site admin) anyone. Names and avatars only, never email.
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
  WHERE NOT EXISTS (SELECT 1 FROM public.trip_participants a WHERE a.trip_id = p_trip_id AND a.user_id = u.id AND a.active)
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

CREATE OR REPLACE FUNCTION public.add_trip_participant(p_trip_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.list_addable_people(p_trip_id) a WHERE a.id = p_user_id) THEN
    RAISE EXCEPTION 'That person cannot be added from here. Send them an invite link instead.' USING ERRCODE = '42501', HINT = 'not_addable';
  END IF;
  -- a new row starts as "no reply yet"; a removed person's row is brought back and the trigger starts their reply afresh
  INSERT INTO public.trip_participants (trip_id, user_id, role, active)
  VALUES (p_trip_id, p_user_id, 'participant', true)
  ON CONFLICT (trip_id, user_id) DO UPDATE SET active = true, role = 'participant', updated_at = now();
  INSERT INTO public.activity_feed (trip_id, actor, verb, entity, metadata)
  VALUES (p_trip_id, v_uid, 'participant_joined', jsonb_build_object('type', 'participant', 'id', p_user_id, 'label', 'participant'), jsonb_build_object('user_id', p_user_id, 'via', 'organiser'));
END
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Organiser invite links
-- ---------------------------------------------------------------------------------------------------------------------
-- A link keeps used_by empty, so every older check still sees a valid code. This trigger stops the old single-use calls (mark_invitation_used and friends) from changing who used it or how often;
-- only join_trip_via_link (it sets app.invite_link_redeem for its own transaction) counts a use. Changing the expiry, status or revoked columns is not blocked.
CREATE OR REPLACE FUNCTION public.guard_link_invitation_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF OLD.multi_use AND coalesce(current_setting('app.invite_link_redeem', true), '') <> '1' THEN
    NEW.used_by := OLD.used_by;
    NEW.used_at := OLD.used_at;
    NEW.current_uses := OLD.current_uses;
    NEW.multi_use := true;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS guard_link_invitation_update ON public.invitations;
CREATE TRIGGER guard_link_invitation_update
  BEFORE UPDATE ON public.invitations
  FOR EACH ROW EXECUTE FUNCTION public.guard_link_invitation_update();

CREATE OR REPLACE FUNCTION public.create_trip_invitation(p_trip_id uuid, p_max_uses integer DEFAULT 30, p_days integer DEFAULT 14)
 RETURNS TABLE(invitation_id uuid, code text, expires_at timestamptz, max_uses integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_live integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  PERFORM public._assert_active_manager(p_trip_id, v_uid);
  IF NOT EXISTS (SELECT 1 FROM public.trips t WHERE t.id = p_trip_id) THEN
    RAISE EXCEPTION 'Trip not found' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF p_max_uses IS NULL OR p_max_uses < 1 OR p_max_uses > 200 THEN
    RAISE EXCEPTION 'A link can be used by between 1 and 200 people' USING ERRCODE = '22023', HINT = 'bad_max_uses';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 60 THEN
    RAISE EXCEPTION 'A link can last between 1 and 60 days' USING ERRCODE = '22023', HINT = 'bad_days';
  END IF;
  SELECT count(*)::integer INTO v_live FROM public.invitations i
  WHERE i.trip_id = p_trip_id AND i.multi_use AND i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at > now());
  IF v_live >= 20 THEN
    RAISE EXCEPTION 'This trip already has 20 live invite links. Switch one off before making another.' USING ERRCODE = '22023', HINT = 'too_many_links';
  END IF;
  RETURN QUERY
  INSERT INTO public.invitations (created_by, trip_id, expires_at, max_uses, multi_use)
  VALUES (v_uid, p_trip_id, now() + make_interval(days => p_days), p_max_uses, true)
  RETURNING invitations.id, invitations.code, invitations.expires_at, invitations.max_uses;
END
$$;

CREATE OR REPLACE FUNCTION public.revoke_invitation(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  SELECT i.trip_id INTO v_trip FROM public.invitations i WHERE i.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That invite is already gone' USING ERRCODE = 'P0002', HINT = 'not_found';
  END IF;
  IF v_trip IS NULL THEN
    IF NOT public.is_admin(v_uid) THEN
      RAISE EXCEPTION 'Only trip organizers and admins can do this' USING ERRCODE = '42501', HINT = 'not_organizer';
    END IF;
  ELSE
    PERFORM public._assert_active_manager(v_trip, v_uid);
  END IF;
  UPDATE public.invitations
  SET revoked_at = coalesce(revoked_at, now()), revoked_by = coalesce(revoked_by, v_uid), expires_at = least(coalesce(expires_at, now()), now() - interval '1 second'), status = 'expired'::public.invitation_status
  WHERE id = p_id;
END
$$;

CREATE OR REPLACE FUNCTION public.list_trip_invitations(p_trip_id uuid)
 RETURNS TABLE(id uuid, code text, created_by uuid, created_by_name text, created_at timestamptz, expires_at timestamptz, max_uses integer, current_uses integer, revoked_at timestamptz, multi_use boolean, state text)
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
  SELECT i.id, i.code, i.created_by, coalesce(nullif(btrim(u.full_name), ''), nullif(btrim(u.first_name), ''), 'An organiser'), i.created_at, i.expires_at, i.max_uses, i.current_uses, i.revoked_at, i.multi_use,
         CASE
           WHEN i.revoked_at IS NOT NULL THEN 'revoked'
           WHEN NOT i.multi_use AND i.used_by IS NOT NULL THEN 'used'
           WHEN i.expires_at IS NOT NULL AND i.expires_at <= now() THEN CASE WHEN i.max_uses IS NOT NULL AND i.current_uses >= i.max_uses THEN 'used_up' ELSE 'expired' END
           ELSE 'live'
         END
  FROM public.invitations i
  LEFT JOIN public.users u ON u.id = i.created_by
  WHERE i.trip_id = p_trip_id
  ORDER BY i.created_at DESC, i.id;
END
$$;

-- Join a trip through a link. For the signed-in person (p_user_id empty or their own id). The sign-up function may call it with the service role, naming the new account.
-- Once per person; refuses a link that is revoked, expired or used up, and refuses someone an organiser removed. Returns { trip_id, joined, already_member }.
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
    RAISE EXCEPTION 'An organiser took you off this trip. Ask them to add you back.' USING ERRCODE = '42501', HINT = 'removed';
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

  INSERT INTO public.trip_participants (trip_id, user_id, role) VALUES (v_inv.trip_id, v_uid, 'participant') ON CONFLICT (trip_id, user_id) DO NOTHING;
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 7b. Who counts, in the two counting functions the app and the invitation page can call: only active people (removed people are not "going")
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_confirmed_count(p_trip_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT COUNT(*)::INTEGER
  FROM trip_participants
  WHERE trip_id = p_trip_id
    AND confirmation_status = 'confirmed'
    AND active;
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7c. redeem_invitation (from 20261222090000_atomic_creates.sql, applied first): the same function, now refusing a multi-use link. Without this, calling it
--     directly with a link code would join even after the link was switched off or had reached its limit.
-- ---------------------------------------------------------------------------------------------------------------------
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
REVOKE ALL ON FUNCTION public.redeem_invitation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Grants (every function on purpose; nothing for anon or PUBLIC)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  v_auth text[] := ARRAY[
    'public.offer_waitlist_place(uuid,uuid,integer)', 'public.withdraw_waitlist_offer(uuid,uuid)', 'public.set_participant_role(uuid,uuid,text)', 'public.list_addable_people(uuid)',
    'public.add_trip_participant(uuid,uuid)', 'public.create_trip_invitation(uuid,integer,integer)', 'public.revoke_invitation(uuid)', 'public.list_trip_invitations(uuid)',
    'public.join_trip_via_link(text,uuid)', 'public.next_waitlist_candidate(uuid,timestamptz)'];
  v_svc text[] := ARRAY['public.lapse_expired_waitlist_offers(uuid,timestamptz)', 'public.join_trip_via_link(text,uuid)', 'public.next_waitlist_candidate(uuid,timestamptz)'];
  v_none text[] := ARRAY['public._capacity_check(uuid,uuid,timestamptz)', 'public.enforce_capacity_limit()', 'public.guard_participant_waitlist_columns()', 'public.guard_last_organiser()', 'public.guard_link_invitation_update()', 'public.revoke_links_of_former_organiser()', 'public._assert_active_manager(uuid,uuid)'];
  s text;
BEGIN
  FOREACH s IN ARRAY (v_auth || v_svc || v_none) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', s);
  END LOOP;
  FOREACH s IN ARRAY v_auth LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', s);
  END LOOP;
  FOREACH s IN ARRAY v_svc LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', s);
  END LOOP;
  FOREACH s IN ARRAY v_none LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', s);
  END LOOP;
END
$$;
REVOKE ALL ON TABLE public.invitation_redemptions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.invitation_redemptions TO service_role;
