SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Organisers and site admins can delete a booking.
--
-- WHAT WAS WRONG
--   The delete rule on bookings named active organisers only. A site admin edits any booking (save_booking), so could make one by mistake and not remove it.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   An active organiser or a site admin may delete. Nobody else: having made the trip grants nothing (20261230100200). Adding and editing are as before.
--   An archived trip still refuses (guard_archived_trip), a linked expense stays (its link clears) and an attached file goes on the clean-up queue, as before.
--
-- OLD SCREENS: nothing changes (none of them deletes a booking). DEPENDS ON: 20261222090000 (_can_manage_trip), and on neither lockdown. RE-RUNNABLE.
-- ROLLBACK: supabase/rehearsal/20261230100000_booking_delete_for_managers_rollback.sql.

DO $$
BEGIN
  IF to_regclass('public.bookings') IS NULL OR to_regprocedure('public._can_manage_trip(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'booking delete: bookings or _can_manage_trip is not here, so this is not the expected database';
  END IF;
END
$$;

DROP POLICY IF EXISTS "Organizers can delete bookings" ON public.bookings;
DROP POLICY IF EXISTS "Trip managers can delete bookings" ON public.bookings;
CREATE POLICY "Trip managers can delete bookings" ON public.bookings FOR DELETE TO authenticated
  USING (public._can_manage_trip(bookings.trip_id, auth.uid()));
