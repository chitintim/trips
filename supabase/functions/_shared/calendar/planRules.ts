// MIRROR of the Plan screen's rules for bookings (src/features/plan/lib/derivedMilestones.ts), so the calendar feed and the Plan screen agree on what a stay is and
// how long it lasts. The functions are held to the original by scripts/check-contract-drift.mjs; the word lists by src/features/calendar/planAgreement.test.ts.
import { addDays } from '../time/ymd.ts'

export interface StayBooking {
  title: string
  vendor?: string | null
  notes?: string | null
  status?: string
  booking_date?: string | null
  end_date?: string | null
}
type Booking = StayBooking
type PlanBooking = StayBooking
type BookingText = Pick<Booking, 'title' | 'vendor' | 'notes'>

export const ACCOMMODATION_STRONG = /\b(hotel|hostel|airbnb|apartment|chalet|resort|lodge|villa|guesthouse|guest house|b&b|bnb|accommodation)\b/i
export const ACCOMMODATION_WEAK = /\b(inn|room|rooms|stay|stays)\b/i
export const DINING_OR_TICKET = /\b(dinner|lunch|breakfast|brunch|restaurant|cafe|café|bar|pub|table|reservation|tickets?|tour|lesson|class|spa|massage)\b/i

export function isLiveBooking(booking: Pick<Booking, 'status'>): boolean {
  return booking.status !== 'cancelled'
}

export function bookingLooksLikeAccommodation(booking: BookingText): boolean {
  const head = `${booking.title} ${booking.vendor ?? ''}`
  if (DINING_OR_TICKET.test(booking.title) && !ACCOMMODATION_STRONG.test(booking.title)) return false
  return ACCOMMODATION_STRONG.test(`${head} ${booking.notes ?? ''}`) || ACCOMMODATION_WEAK.test(head)
}

export function bookingStayEnd(booking: Pick<PlanBooking, 'booking_date' | 'end_date'>): string | null {
  const start = booking.booking_date
  if (!start) return null
  const end = booking.end_date
  if (end && end >= start) return end
  return addDays(start, 1)
}
