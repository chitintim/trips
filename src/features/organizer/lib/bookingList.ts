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

/** The words the editor has for a status. A cancelled booking has a badge instead. */
const STATUS_WORD: Record<string, string> = { reserved: 'Not paid yet', paid: 'Paid' }

/** The quiet second line of a booking. `amount`, `date` and `place` arrive ready to show. */
export function bookingDetails(
  booking: Pick<Booking, 'status' | 'vendor' | 'confirmation_ref' | 'refundable' | 'expense_id' | 'timeline_event_id'>,
  shown: { amount?: string | null; date?: string | null; place?: string | null }
): string[] {
  // Two lines: what was bought, then when, where and what it is linked to. One run of them all was too long to read at 14px.
  const line = (parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ')
  return [
    line([
    STATUS_WORD[booking.status] ?? null,
    shown.amount,
    booking.vendor,
    booking.confirmation_ref ? `ref ${booking.confirmation_ref}` : null,
    ]),
    line([
    shown.date,
    booking.refundable ? 'refundable' : null,
    shown.place,
    booking.expense_id ? 'Expense linked' : null,
    booking.timeline_event_id ? 'On the plan' : null,
    ]),
  ].filter(Boolean)
}
