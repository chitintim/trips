SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Whoever can edit a booking can delete it.
--
-- WHAT WAS WRONG
--   The delete rule on bookings named active organisers only. A site admin edits any booking (save_booking), and the person who made the trip books and changes one
--   (mark_booked) and is offered Organiser tools, so both could make a booking by mistake and not remove it.
--
-- WHAT CHANGES, IN PLAIN WORDS
--   The same three may now delete: an active organiser, a site admin, the person who made the trip. Nobody else. Adding and editing are as before.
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
  USING (public._can_manage_trip(bookings.trip_id, auth.uid())
         OR EXISTS (SELECT 1 FROM public.trips t WHERE t.id = bookings.trip_id AND t.created_by = auth.uid()));
