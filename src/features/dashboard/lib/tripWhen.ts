import { effectiveTripStage } from '../../../lib/tripStage'
import { diffDays } from '../../../lib/time'
import type { Trip } from '../../../types'

/** "16 days to go", "Day 2 of 8", or "Happening now" for a trip marked under way before its dates. Empty once it is over. */
export function tripWhen(trip: Pick<Trip, 'status' | 'start_date' | 'end_date'>, today: string): string {
  if (trip.start_date > today) {
    if (effectiveTripStage(trip, today) === 'trip_ongoing') return 'Happening now'
    const days = diffDays(today, trip.start_date) ?? 0
    return `${days} day${days === 1 ? '' : 's'} to go`
  }
  if (effectiveTripStage(trip, today) === 'trip_completed') return ''
  return today > trip.end_date ? 'Happening now' : `Day ${(diffDays(trip.start_date, today) ?? 0) + 1} of ${(diffDays(trip.start_date, trip.end_date) ?? 0) + 1}`
}
