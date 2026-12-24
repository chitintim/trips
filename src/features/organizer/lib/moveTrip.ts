/** What moving a trip touches, and the message that tells the group. Pure. */
import { formatDateRange } from '../../../lib/time'
import { isTravelDetailsEvent } from '../../people/lib/travelDetails'
import { offerable } from '../../../lib/deletedMember'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { TimelineEvent } from '../../../types'

export interface Dates {
  start: string
  end: string
}

export interface MoveImpact {
  /** Has anybody answered "Are you coming?". Without that there is nothing to warn about. */
  anyReply: boolean
  /** First names of the people who said yes. */
  going: string[]
  replied: number
  bookings: string[]
  travellers: string[]
  planItems: string[]
}

const outside = (date: string | null | undefined, d: Dates) => !!date && (date.slice(0, 10) < d.start || date.slice(0, 10) > d.end)

const firstName = (p: ParticipantWithUser | undefined) => (p?.user?.full_name || 'Someone').split(' ')[0]

export function moveImpact(
  next: Dates,
  people: ReadonlyArray<ParticipantWithUser>,
  bookings: ReadonlyArray<{ title: string; status: string; booking_date: string | null; end_date?: string | null }>,
  events: ReadonlyArray<TimelineEvent>
): MoveImpact {
  const here = offerable([...people])
  const answered = here.filter((p) => p.confirmation_status && p.confirmation_status !== 'pending' && p.confirmation_status !== 'cancelled')
  const going = answered.filter((p) => p.confirmation_status === 'confirmed').map(firstName)
  const travellerIds = new Set(events.filter(isTravelDetailsEvent).flatMap((e) => e.participant_ids ?? []))
  return {
    anyReply: answered.length > 0,
    going,
    replied: answered.length,
    bookings: bookings.filter((b) => b.status !== 'cancelled' && (outside(b.booking_date, next) || outside(b.end_date, next))).map((b) => b.title),
    travellers: here.filter((p) => travellerIds.has(p.user_id)).map(firstName),
    planItems: events.filter((e) => !isTravelDetailsEvent(e) && outside(e.event_date, next)).map((e) => e.title),
  }
}

/** "24–31 Jan"; the year is kept only when the two ranges are not in one same year. */
export function rangePair(next: Dates, was: Dates): { next: string; was: string } {
  const years = new Set([next.start, next.end, was.start, was.end].map((d) => d.slice(0, 4)))
  const words = (d: Dates) => {
    const text = formatDateRange(d.start, d.end)
    return years.size === 1 ? text.replace(` ${d.start.slice(0, 4)}`, '') : text
  }
  return { next: words(next), was: words(was) }
}

export function movedMessage(tripName: string, next: Dates, was: Dates, link: string, askedAgain = false): string {
  const r = rangePair(next, was)
  const look = `${tripName} is now ${r.next} instead of ${r.was}. If you've booked anything, have a look that it still works`
  return askedAgain
    ? `${look}. I've asked everybody again, so could you say if you can still come?\n${link}`
    : `${look}, and tell me if the new dates don't suit you.\n${link}`
}
