import { effectiveTripStage } from '../../../lib/tripStage'
import type { Trip } from '../../../types'

/** Which trips are a person's own, and the order "Your trips" shows them in. Pure functions. */

type TripLike = Pick<Trip, 'id' | 'status' | 'start_date' | 'end_date' | 'is_public' | 'created_by'> & { is_member?: boolean }

/**
 * Is this trip one of "your trips"? RLS shows a person their own trips plus every public trip, so a trip that
 * is not public is theirs by definition. A PUBLIC trip is theirs only when they made it or are on its roster
 * (`is_member`, from useTrips); a public trip they merely can see is "other public trips".
 */
export function isMyTrip(trip: Pick<TripLike, 'is_public' | 'created_by' | 'is_member'>, userId: string): boolean {
  return !trip.is_public || trip.is_member === true || trip.created_by === userId
}

export interface OrderedDashboardTrips<T> {
  /** Current trips: under way first, then upcoming by date. */
  active: T[]
  /** Past trips, newest first. */
  past: T[]
}

/**
 * Order "Your trips" by date alone: something waiting for the person is a badge on the card and moves nothing.
 */
export function orderDashboardTrips<T extends TripLike>(
  trips: T[],
  today: Date | string = new Date()
): OrderedDashboardTrips<T> {
  const past: T[] = []
  const ongoing: T[] = []
  const upcoming: T[] = []

  for (const trip of trips) {
    const stage = effectiveTripStage(trip, today)
    if (stage === 'trip_completed') past.push(trip)
    else if (stage === 'trip_ongoing') ongoing.push(trip)
    else upcoming.push(trip)
  }

  const byStartAsc = (a: T, b: T) => a.start_date.localeCompare(b.start_date)
  ongoing.sort(byStartAsc)
  upcoming.sort(byStartAsc)
  past.sort((a, b) => b.start_date.localeCompare(a.start_date))

  return { active: [...ongoing, ...upcoming], past }
}
