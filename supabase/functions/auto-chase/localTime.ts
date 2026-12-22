// Whose clock is it? Every reminder time in the engine is read on the clock of the PERSON who will get the email (users.time_zone, else the zone of
// the trip the email is about, else Europe/London), and every "today" that is about a trip is read on the TRIP's clock. All of it comes from the
// shared time model (_shared/time, docs/TIME.md); nothing in the engine reads the server's own time zone.
import { DEFAULT_TRIP_ZONE, isValidZone, todayInZone, wallClock, zoneTimeLabel } from '../_shared/time/zones.ts'
import { tripZone } from '../_shared/time/tripToday.ts'

/** A person's daily email is sent in the first run at or after this local hour (reminder_engine_config.digest_hour, default 8)... */
export const DEFAULT_DIGEST_HOUR = 8
/** ...and not after this local hour: a run that was down all morning does not wake someone at 11 pm; their email waits for the next morning. */
export const DIGEST_LAST_HOUR = 20

export { tripZone, zoneTimeLabel }

/** The zone a person's email is written in: their own, else the first trip zone given, else London. */
export function recipientZone(user: { time_zone?: string | null } | null | undefined, tripZones: ReadonlyArray<string> = []): string {
  if (isValidZone(user?.time_zone)) return user!.time_zone as string
  for (const z of tripZones) if (isValidZone(z)) return z
  return DEFAULT_TRIP_ZONE
}

export function localHour(now: Date, zone: string): number {
  return Math.floor(wallClock(now, zone).minutes / 60)
}

export function localDate(now: Date, zone: string): string {
  return todayInZone(now, zone)
}

/** "08:30" on the clock of `zone`. */
export function localTimeText(now: Date, zone: string): string {
  return wallClock(now, zone).time
}

/** Is it, right now, inside the window in which this person's daily email may go out? */
export function digestWindowOpen(now: Date, zone: string, digestHour: number = DEFAULT_DIGEST_HOUR): boolean {
  const h = localHour(now, zone)
  return h >= digestHour && h < DIGEST_LAST_HOUR
}
