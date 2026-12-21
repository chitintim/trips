// "Today" and "now" for a trip. Pure; the clock is always an argument, so a test can pin it and a screen can pass the ticking `useNow()` value.
// A twin of this file lives in supabase/functions/_shared/time/. See docs/TIME.md for which of the two "todays" to use where.
import { DEFAULT_TRIP_ZONE, isValidZone, todayInZone, wallClock, type InstantInput } from './zones.ts'
import { formatYmd } from './ymd.ts'

/** The part of a trip these helpers read. `time_zone` is null / missing on every trip made before the zone column existed. */
export interface TripZoneSource { time_zone?: string | null }

/** The IANA zone of the trip: its stored `time_zone` if that is a zone this runtime knows, else Europe/London. */
export function tripZone(trip: TripZoneSource | null | undefined): string {
  const tz = trip?.time_zone
  return isValidZone(tz) ? tz : DEFAULT_TRIP_ZONE
}

/**
 * "Today" on the trip's own calendar, as YYYY-MM-DD. Use this for everything that is about the trip: its stage (ongoing / over), overdue to-dos,
 * "reply-by closed", NOW / NEXT, the plan's past days. A person in Los Angeles looking at a Tokyo trip sees Tokyo's date here.
 */
export function tripToday(trip: TripZoneSource | null | undefined, now: InstantInput = new Date()): string {
  return todayInZone(now, tripZone(trip))
}

/** The trip-zone wall clock right now: { date, time: 'HH:mm', minutes }. NOW / NEXT compares a plan item's stored wall time with this. */
export function tripWallClock(trip: TripZoneSource | null | undefined, now: InstantInput = new Date()): { date: string; time: string; minutes: number } {
  return wallClock(now, tripZone(trip))
}

/**
 * "Today" on the DEVICE's calendar, as YYYY-MM-DD: the date the person using the app sees on their own wall clock. Use this ONLY for form defaults
 * ("date paid", "date of expense"). It reads the device time zone, so on an edge function it is the UTC date: edge code must use tripToday instead.
 * (`new Date().toISOString().slice(0, 10)` is the UTC date, which is yesterday for part of every day east of Greenwich: never use it.)
 */
export function todayLocal(now: Date = new Date()): string {
  return formatYmd({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() })
}
