import { confirmationDeadlineDate } from './rsvpStanding'
import { formatDateFull, replyByInstant, tripZone, type TripZoneSource } from '../../../lib/time'

/**
 * The instant the reply-by deadline ends: the END of its calendar day on the TRIP's clock (docs/TIME.md rule 5), so the
 * chip says "Deadline passed" at the same moment for every viewer.
 */
export function replyByEnd(deadline: string | null | undefined, trip?: TripZoneSource | null): string | null {
  const zone = tripZone(trip)
  const date = confirmationDeadlineDate(deadline, zone)
  return date ? replyByInstant(date, zone) : null
}

/** "18 November 2026": the reply-by date on the trip's calendar. */
export function formatReplyByDate(deadline: string | null | undefined, trip?: TripZoneSource | null): string | null {
  const date = confirmationDeadlineDate(deadline, tripZone(trip))
  return date ? formatDateFull(date) : null
}

/** The Answer the "I'd still like to come" / "I'm out" buttons preselect. */
export const STILL_COMING_LABEL = "I'd still like to come"
export const OUT_LABEL = "I'm out"
