import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { firstNameOf, personName } from './personName'
import type { TravelPerson } from './arrivals'

/** Everybody who could be travelling: not somebody who said no. `short` uses first names, for a sentence about one of them. */
export function travelPeople(participants: ReadonlyArray<ParticipantWithUser>, trackingOn: boolean, short = false): TravelPerson[] {
  return participants
    .filter((p) => p.active !== false && p.confirmation_status !== 'declined' && p.confirmation_status !== 'cancelled')
    .map((p) => ({
      userId: p.user_id,
      name: (short && firstNameOf(p.user)) || personName(p.user),
      coming: !trackingOn || p.confirmation_status === 'confirmed',
    }))
}
