import { dateDerivedStage, effectiveTripStage } from '../../../lib/tripStage'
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

type LandingTripLike = TripLike & Pick<Trip, 'name'>

/**
 * The trip under way (soonest to end), else the nearest upcoming one; never an archived or hidden one.
 * The app no longer offers to jump to it. Only trip-lifecycle/lib/lifecycle.test.ts still calls this.
 */
export function selectLandingTrip<T extends LandingTripLike>(
  trips: T[],
  userId: string,
  today: Date | string = new Date()
): T | null {
  // an archived or hidden trip is never offered
  const candidates = trips.filter((t) => !(t as { archived_at?: string | null }).archived_at && !(t as { hidden?: boolean }).hidden && isMyTrip(t, userId) && effectiveTripStage(t, today) !== 'trip_completed')
  const ongoing = candidates
    .filter((t) => dateDerivedStage(t, today) === 'trip_ongoing')
    .sort((a, b) => a.end_date.localeCompare(b.end_date))
  if (ongoing.length > 0) return ongoing[0]
  const upcoming = candidates
    .filter((t) => dateDerivedStage(t, today) === null) // dates fully in the future
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
  return upcoming[0] ?? null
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
  /** Not used: "Needs you" no longer changes the order. Still accepted while a test outside this package passes it. */
  _attentionCounts: Record<string, number> = {},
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
