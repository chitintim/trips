/** Who sees the codes, and from when. The same day as the assistant says (trip-chat/tools/read/notes.ts), for a person with no earlier journey. */
import { formatDayMonth } from '../../../lib/todos/copy'
import { essentialsFrom } from './essentialsModel'

export interface CodesTrip {
  start_date: string
  confirmation_enabled?: boolean | null
}

const everyone = (trip: CodesTrip) => trip.confirmation_enabled !== true

/** Under the form an organiser types a code into. */
export function codeSeenLine(trip: CodesTrip, today: string): string {
  const from = essentialsFrom(trip.start_date)
  if (today >= from) return `${everyone(trip) ? 'Everyone on the trip' : 'People who are going'} can see this. It is never put in an email.`
  return `${everyone(trip) ? 'Everyone on the trip sees' : 'People who are going see'} this from ${formatDayMonth(from)}, a week before the trip. It is never put in an email.`
}

/** The second line of the organiser's row in Organising. */
export function codesRowLine(trip: CodesTrip, today: string): string {
  const from = essentialsFrom(trip.start_date)
  const who = everyone(trip) ? 'Everyone on the trip sees them' : 'People who are going see them'
  return today >= from ? who : `${who} from ${formatDayMonth(from)}`
}

export const UNPLACED_LINE = 'You said yes after replies closed. An organiser has to give you your place before you can see door codes, tickets and how to pay people.'
