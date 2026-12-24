/** The date an expense is saved with when nobody picks one: today on the TRIP's calendar, not the phone's (review 143 item 11). */
import { tripToday, type TripZoneSource } from './time/tripToday'

export function expenseDay(trip: TripZoneSource, now: Date = new Date()): string {
  return tripToday(trip, now)
}
