-- Puts back the delete rule of 20260706153414 (active organisers only). No data changes. A site admin and the trip's maker are then told they may not delete.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DROP POLICY IF EXISTS "Trip managers can delete bookings" ON public.bookings;
DROP POLICY IF EXISTS "Organizers can delete bookings" ON public.bookings;
CREATE POLICY "Organizers can delete bookings" ON public.bookings FOR DELETE USING (public.is_trip_organizer(trip_id, auth.uid()));
COMMIT;
