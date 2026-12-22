import { rsvpStanding, tripPlaces, type RsvpPersonInput, type RsvpTripInput } from './rsvpStanding'
import { effectiveTripStage } from '../../../lib/tripStage'
import { tripToday } from '../../../lib/time/tripToday'
import type { TripStatus } from '../../../lib/tripStatus'

/**
 * What the viewer's own reply amounts to, for lines that speak to them about it ("You're not going..."). Built on the shared standing rule
 * (rsvpStanding). Only someone who declined, cancelled or was removed is 'out'; not having replied is never 'out', however full the trip is.
 * Null when there is nothing to say: reply tracking off, or the viewer has no row on the trip (a site admin looking in).
 */
export type ViewerReply = 'coming' | 'no_reply' | 'maybe' | 'waitlist' | 'out'

export function viewerReply(
  trip: RsvpTripInput & { status: TripStatus; start_date: string; end_date: string },
  participants: ReadonlyArray<RsvpPersonInput>,
  userId: string | null | undefined,
  now: Date = new Date()
): ViewerReply | null {
  const person = userId ? participants.find((p) => p.user_id === userId) : undefined
  if (!person) return null
  if (person.active === false) return 'out'
  const standing = rsvpStanding({ trip, stage: effectiveTripStage(trip, now), person, places: tripPlaces(trip, participants), today: tripToday(trip, now), now })
  switch (standing.kind) {
    case 'off':
      return null
    case 'removed':
    case 'out':
      return 'out'
    case 'going':
      return 'coming'
    case 'waitlist':
      return 'waitlist'
    default:
      return standing.status === 'interested' || standing.status === 'conditional' ? 'maybe' : 'no_reply'
  }
}
