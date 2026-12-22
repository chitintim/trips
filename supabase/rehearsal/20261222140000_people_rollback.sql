-- ROLLBACK for 20261222140000_people_waitlist_invites.sql (package W4-A). Paste as ONE batch in the SQL editor.
-- Puts the old capacity trigger back (no lock, counts confirmed rows, no waitlist awareness), drops the new triggers and functions, gives signed-in people their DELETE grant on trip_participants back,
-- and drops the redemption table. KEPT on purpose (harmless, and dropping them would lose data): the columns trip_participants.waitlisted_at / waitlist_offer_lapsed_at and
-- invitations.multi_use / revoked_at / revoked_by, and the invite links already made (they behave as ordinary invitations; a link no longer counts uses).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TRIGGER IF EXISTS revoke_links_of_former_organiser ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_last_organiser_delete ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_last_organiser ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_participant_waitlist_columns ON public.trip_participants;
DROP TRIGGER IF EXISTS guard_link_invitation_update ON public.invitations;
DROP TRIGGER IF EXISTS trigger_enforce_capacity ON public.trip_participants;

-- the previous body of enforce_capacity_limit (from the live dump, supabase/baseline/20261221000000_baseline_functions.sql)
CREATE OR REPLACE FUNCTION public.enforce_capacity_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_capacity INTEGER;
  v_confirmed_count INTEGER;
  v_confirmation_enabled BOOLEAN;
BEGIN
  -- Only enforce when confirming (not when updating other fields)
  IF NEW.confirmation_status = 'confirmed' AND 
     (OLD.confirmation_status IS NULL OR OLD.confirmation_status != 'confirmed') THEN

    -- Check if confirmation system is enabled for this trip
    SELECT confirmation_enabled, capacity_limit 
    INTO v_confirmation_enabled, v_capacity
    FROM trips
    WHERE id = NEW.trip_id;

    -- Only enforce if confirmation is enabled and capacity is set
    IF NOT v_confirmation_enabled OR v_capacity IS NULL THEN
      NEW.confirmed_at := NOW();
      RETURN NEW;
    END IF;

    -- Count currently confirmed participants (excluding this one)
    SELECT COUNT(*)::INTEGER INTO v_confirmed_count
    FROM trip_participants
    WHERE trip_id = NEW.trip_id
      AND confirmation_status = 'confirmed'
      AND user_id != NEW.user_id;

    -- If at capacity, move to waitlist instead
    IF v_confirmed_count >= v_capacity THEN
      NEW.confirmation_status := 'waitlist';
      NEW.confirmed_at := NULL;
      -- Add automatic note explaining what happened
      IF NEW.confirmation_note IS NULL OR NEW.confirmation_note = '' THEN
        NEW.confirmation_note := 'Automatically moved to waitlist - trip at capacity';
      END IF;
    ELSE
      -- Set confirmation timestamp for priority ordering
      NEW.confirmed_at := NOW();
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
CREATE TRIGGER trigger_enforce_capacity BEFORE INSERT OR UPDATE OF confirmation_status ON public.trip_participants FOR EACH ROW EXECUTE FUNCTION public.enforce_capacity_limit();
GRANT EXECUTE ON FUNCTION public.enforce_capacity_limit() TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.join_trip_via_link(text, uuid);
DROP FUNCTION IF EXISTS public.list_trip_invitations(uuid);
DROP FUNCTION IF EXISTS public.revoke_invitation(uuid);
DROP FUNCTION IF EXISTS public.create_trip_invitation(uuid, integer, integer);
DROP FUNCTION IF EXISTS public.add_trip_participant(uuid, uuid);
DROP FUNCTION IF EXISTS public.list_addable_people(uuid);
DROP FUNCTION IF EXISTS public.set_participant_role(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.next_waitlist_candidate(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.lapse_expired_waitlist_offers(uuid, timestamptz);
DROP FUNCTION IF EXISTS public.withdraw_waitlist_offer(uuid, uuid);
DROP FUNCTION IF EXISTS public.offer_waitlist_place(uuid, uuid, integer);
DROP FUNCTION IF EXISTS public.guard_link_invitation_update();
DROP FUNCTION IF EXISTS public.guard_last_organiser();
DROP FUNCTION IF EXISTS public.guard_participant_waitlist_columns();
DROP FUNCTION IF EXISTS public._capacity_check(uuid, uuid, timestamptz);
DROP FUNCTION IF EXISTS public.revoke_links_of_former_organiser();
DROP FUNCTION IF EXISTS public._assert_active_manager(uuid, uuid);
DROP TABLE IF EXISTS public.invitation_redemptions;
GRANT DELETE ON public.trip_participants TO authenticated;
COMMIT;
