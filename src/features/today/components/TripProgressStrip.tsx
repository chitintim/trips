import { TripTop } from './TripTop'
import type { Trip } from '../../../types'

export interface TripProgressStripProps {
  trip: Trip
}

/** The on-trip top of Today ("Day 2 of 8"): TripTop for a trip under way. */
export function TripProgressStrip({ trip }: TripProgressStripProps) {
  return <TripTop trip={trip} stage="trip_ongoing" />
}
