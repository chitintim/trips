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

/**
 * A booking's second line, in the list: two short lines, the money and then the one date that matters (the free-cancellation sentence, else the
 * booking's date; with a deadline still to come, the row adds the time left beneath it). The vendor or place is named only when there is nothing about money. The rest (reference, links, refundable) is in the booking itself.
 * `amount`, `date`, `place` and `deadline` arrive ready to show.
 */
export function bookingDetails(
  booking: Pick<Booking, 'status'>,
  shown: { amount?: string | null; date?: string | null; place?: string | null; vendor?: string | null; deadline?: string | null }
): string[] {
  const money = [STATUS_WORD[booking.status], shown.amount].filter(Boolean).join('\u00a0· ')
  const when = shown.deadline || shown.date || (money ? null : shown.vendor || shown.place)
  return [money, when].filter((line): line is string => !!line)
}
