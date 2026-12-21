// The "reply by" deadline of a trip (trips.confirmation_deadline, a timestamptz) means THE END OF A CALENDAR DAY in the trip's zone.
// Two shapes are stored and both are read here:
//  - legacy rows: the organiser picked a date and the old form saved `new Date('YYYY-MM-DD').toISOString()`, i.e. exactly 00:00:00 UTC of that date.
//    The UTC date of such a value IS the date that was picked; the deadline is the end of that date in the trip zone.
//  - new rows: the end-of-day instant in the trip zone, written by `replyByInstant(date, tz)`. It is never exactly midnight UTC, so the two shapes cannot be confused.
// A twin of this file lives in supabase/functions/_shared/time/. See docs/TIME.md.
import { endOfDayInZone, toInstant, todayInZone, type InstantInput } from './zones.ts'
import { formatYmd } from './ymd.ts'

/** The calendar date the deadline falls on, in `tz`, as YYYY-MM-DD (null for no deadline or an invalid one). */
export function replyByDate(deadline: InstantInput | null | undefined, tz: string): string | null {
  const dt = toInstant(deadline)
  if (!dt) return null
  if (dt.getUTCHours() === 0 && dt.getUTCMinutes() === 0 && dt.getUTCSeconds() === 0 && dt.getUTCMilliseconds() === 0) {
    return formatYmd({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() })
  }
  return todayInZone(dt, tz)
}

/** The instant the reply-by deadline expires: the last millisecond of its date in `tz`. null for no deadline. */
export function replyByEndsAt(deadline: InstantInput | null | undefined, tz: string): Date | null {
  const date = replyByDate(deadline, tz)
  return date ? endOfDayInZone(date, tz) : null
}

/** Has the reply-by deadline passed at `now`? false when there is no deadline. Every viewer, in every zone, gets the same answer. */
export function isReplyByClosed(deadline: InstantInput | null | undefined, tz: string, now: InstantInput = new Date()): boolean {
  const ends = replyByEndsAt(deadline, tz)
  const at = toInstant(now)
  return !!ends && !!at && at.getTime() > ends.getTime()
}

/** What to store when an organiser picks a reply-by DATE: the end of that date in the trip zone, as an ISO instant. null for an invalid date. */
export function replyByInstant(date: string, tz: string): string | null {
  const dt = endOfDayInZone(date, tz)
  return dt ? dt.toISOString() : null
}
