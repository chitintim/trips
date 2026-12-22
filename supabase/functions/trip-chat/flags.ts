/**
 * TRIP_CHAT_ACTIONS: off (default) | on | comma-separated tokens, each a trip id or `upcoming`
 * (e.g. `upcoming,<trip-id>`). Unknown tokens simply match nothing.
 *
 * `upcoming` matches a trip that has not finished long ago, using trips.end_date, or trips.start_date when
 * there is no end date: that date is today (UTC) or later, or at most UPCOMING_GRACE_DAYS days in the past
 * (people keep adding expenses and settling up just after a trip). A trip with neither date (still being
 * planned) matches too. If the dates were not loaded or are malformed it does NOT match (fail closed).
 * Ids, `on` and `off` behave as always.
 *
 * Gates ALL propose_* tools (they stay declared, so the tools array and the
 * prompt cache never change; they just answer "not switched on"). The old
 * organiser-only `propose_actions` changeset tool no longer exists (it ignored
 * these switches); Organise with AI covers that job.
 * The handler calls this once per turn; everything else reads that one decision.
 */
import { addDays, isYmd } from '../_shared/time/ymd.ts'
import { todayInZone } from '../_shared/time/zones.ts'

export const UPCOMING_GRACE_DAYS = 30

export interface TripDates { start_date?: string | null; end_date?: string | null }

function dateOnly(v: string | null | undefined): string | null | 'bad' {
  if (v === null) return null
  if (typeof v !== 'string') return 'bad'
  const d = v.slice(0, 10)
  return isYmd(d) ? d : 'bad'
}

/** True when the trip is not long finished (see header). `now` is injectable for tests. */
export function tripIsUpcoming(trip: TripDates | null | undefined, now: Date = new Date()): boolean {
  if (!trip || trip.start_date === undefined || trip.end_date === undefined) return false
  const end = dateOnly(trip.end_date)
  const start = dateOnly(trip.start_date)
  if (end === 'bad' || start === 'bad') return false
  const ref = end ?? start
  if (ref === null) return true
  const cutoff = addDays(todayInZone(now, 'UTC'), -UPCOMING_GRACE_DAYS) // UTC on purpose: the SQL twin _chat_trip_upcoming counts in UTC
  return ref >= cutoff
}

/**
 * TRIP_CHAT_MORE_ACTIONS: the server-side switch for ONLY the five newer actions (claim items, "I wasn't there", RSVP, record a
 * payment, edit a to-do). Unset (or anything else) = on; off | false | 0 = those five are not sent to the model and the prompt does
 * not mention them. Everything else in chat, including the older actions, is unaffected. It never switches anything ON:
 * TRIP_CHAT_ACTIONS and the database switches still apply.
 */
export function moreActionsOn(flag: string | undefined | null): boolean {
  return !['off', 'false', '0'].includes((flag ?? '').trim().toLowerCase())
}

export function actionsEnabledFor(flag: string | undefined | null, tripId: string, trip?: TripDates | null, now: Date = new Date()): boolean {
  const v = (flag ?? '').trim().toLowerCase()
  if (!v || v === 'off' || v === 'false' || v === '0') return false
  if (v === 'on' || v === 'true' || v === '1' || v === 'all') return true
  const tokens = v.split(',').map((s) => s.trim()).filter(Boolean)
  if (tokens.includes(tripId.toLowerCase())) return true
  return tokens.includes('upcoming') && tripIsUpcoming(trip, now)
}
