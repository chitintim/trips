import { parseDatesPending } from '../../today/lib/datePoll'
import type { TripWithCount } from '../../../lib/queries/useTrip'

/** True while the group is still choosing the dates: the trip's stored dates are a placeholder and are not shown. */
export function datesUndecided(trip: Pick<TripWithCount, 'chase_settings'>): boolean {
  return parseDatesPending(trip.chase_settings).pending
}
