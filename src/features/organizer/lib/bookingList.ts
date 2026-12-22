import type { Booking } from '../../../lib/queries/useBookings'

/**
 * The order of the bookings list: money deadlines first (live bookings whose free cancellation is still open, soonest first), then the rest as they
 * came, cancelled ones last.
 */
export function sortBookings<T extends Pick<Booking, 'status' | 'cancellation_deadline'>>(bookings: ReadonlyArray<T>, now: number): T[] {
  const deadlineOf = (b: T) => {
    const at = b.status !== 'cancelled' && b.cancellation_deadline ? new Date(b.cancellation_deadline).getTime() : NaN
    return at > now ? at : Infinity
  }
  const rank = (b: T) => (b.status === 'cancelled' ? 2 : deadlineOf(b) === Infinity ? 1 : 0)
  return [...bookings].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? deadlineOf(a) - deadlineOf(b) : 0))
}
