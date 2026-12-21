import { tripToday, tripZone } from '../../../lib/time'

/** `trips.time_zone` exists since the time-zone migration but is not in the generated types yet. */
function zoneSource(trip: object | null | undefined): { time_zone?: string | null } {
  return { time_zone: (trip as { time_zone?: string | null } | null | undefined)?.time_zone ?? null }
}

/** The trip's own clock zone (Europe/London when none is stored). */
export function zoneOfTrip(trip: object | null | undefined): string {
  return tripZone(zoneSource(trip))
}

/** Today's date on the trip's own calendar. */
export function todayOfTrip(trip: object | null | undefined, now: Date = new Date()): string {
  return tripToday(zoneSource(trip), now)
}
