// The one set of display formatters (en-GB). Calendar dates are formatted from their numbers (no Date, no time zone, no Intl), and instants from the
// numeric wall clock of a NAMED zone, so the text is the same on every device and every ICU version ("Sep" never becomes "Sept").
// A twin of this file lives in supabase/functions/_shared/time/. See docs/TIME.md for what each kind of value is shown in.
import { dayOfWeek, diffDays, parseYmd } from './ymd.ts'
import { deviceZone, sameClock, toInstant, todayInZone, wallClock, zoneName, zoneParts, zoneTimeLabel, wallTimeToInstant, parseTime, type InstantInput } from './zones.ts'

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Shown instead of a date or time that is missing or invalid. Callers that want nothing there can test for null first. */
export const NO_DATE = ''

/**
 * THE CLOCK SWITCH. How every time people read is written, in the app and in emails: '24h' gives "17:00", '12h' gives "5:00 pm".
 * To change it, change this one value here and in the twin file (scripts/check-contract-drift.mjs fails until both match).
 * Stored values, form inputs and arithmetic always stay 24-hour.
 */
export const CLOCK_STYLE: '24h' | '12h' = '24h'

/** An hour and a minute as people read them. Every formatter below that shows a time goes through this. */
export function clockText(h: number, mi: number, style: '24h' | '12h' = CLOCK_STYLE): string {
  const mm = String(mi).padStart(2, '0')
  if (style === '24h') return `${String(h).padStart(2, '0')}:${mm}`
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'am' : 'pm'}`
}

/** "5 Jan 2026" */
export function formatDate(date: string | null | undefined): string {
  const p = parseYmd(date)
  return p ? `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}` : NO_DATE
}

/** "5 Jan" (no year) */
export function formatDateShort(date: string | null | undefined): string {
  const p = parseYmd(date)
  return p ? `${p.d} ${MONTHS_SHORT[p.m - 1]}` : NO_DATE
}

/** "Mon 5 Jan" (add `{ year: true }` for "Mon 5 Jan 2026") */
export function formatDay(date: string | null | undefined, opts: { year?: boolean } = {}): string {
  const p = parseYmd(date)
  const dow = date ? dayOfWeek(date) : null
  if (!p || dow === null) return NO_DATE
  return `${DAYS_SHORT[dow]} ${p.d} ${MONTHS_SHORT[p.m - 1]}${opts.year ? ' ' + p.y : ''}`
}

/** "Monday 5 January 2026" */
export function formatDateLong(date: string | null | undefined): string {
  const p = parseYmd(date)
  const dow = date ? dayOfWeek(date) : null
  if (!p || dow === null) return NO_DATE
  return `${DAYS_LONG[dow]} ${p.d} ${MONTHS_LONG[p.m - 1]} ${p.y}`
}

/** "5 January 2026" */
export function formatDateFull(date: string | null | undefined): string {
  const p = parseYmd(date)
  return p ? `${p.d} ${MONTHS_LONG[p.m - 1]} ${p.y}` : NO_DATE
}

/** "5 January" */
export function formatMonthDay(date: string | null | undefined): string {
  const p = parseYmd(date)
  return p ? `${p.d} ${MONTHS_LONG[p.m - 1]}` : NO_DATE
}

/** "January 2026" */
export function formatMonthYear(date: string | null | undefined): string {
  const p = parseYmd(date)
  return p ? `${MONTHS_LONG[p.m - 1]} ${p.y}` : NO_DATE
}

/**
 * A trip's dates: "5–7 Jan 2026" (same month), "28 Feb – 2 Mar 2026" (same year), "30 Dec 2025 – 2 Jan 2026" (across a year), "5 Jan 2026" (one day).
 * One date missing gives the other; both missing gives ''.
 */
export function formatDateRange(start: string | null | undefined, end: string | null | undefined): string {
  const a = parseYmd(start)
  const b = parseYmd(end)
  if (!a && !b) return NO_DATE
  if (!a || !b) return formatDate(start ?? end)
  if (a.y === b.y && a.m === b.m && a.d === b.d) return formatDate(start)
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${MONTHS_SHORT[a.m - 1]} ${a.y}`
  if (a.y === b.y) return `${a.d} ${MONTHS_SHORT[a.m - 1]} – ${b.d} ${MONTHS_SHORT[b.m - 1]} ${b.y}`
  return `${formatDate(start)} – ${formatDate(end)}`
}

/** A stored `time` ("09:00" or "09:00:00") as "09:00" (CLOCK_STYLE; no zone conversion). '' if it is not a time. */
export function formatTime(time: string | null | undefined): string {
  const t = parseTime(time)
  return t ? clockText(t.h, t.mi) : NO_DATE
}

/** "09:00–11:30"; one end missing gives the other; both missing gives ''. */
export function formatTimeRange(start: string | null | undefined, end: string | null | undefined): string {
  const a = formatTime(start)
  const b = formatTime(end)
  return a && b ? `${a}–${b}` : a || b
}

/**
 * A plan time (destination wall clock, no zone stored): "09:00", plus " Tokyo time" when the VIEWER's clock differs from the trip's on that date.
 * `date` is the plan day, needed because the offset difference depends on the date (daylight saving).
 */
export function formatPlanTime(time: string | null | undefined, date: string, tripTz: string, viewerTz: string = deviceZone()): string {
  const t = formatTime(time)
  if (!t) return NO_DATE
  const at = wallTimeToInstant(date, time as string, tripTz)
  if (!at) return t
  return sameClock(at, tripTz, viewerTz) ? t : `${t} ${zoneTimeLabel(tripTz)}`
}

/** The trip zone's short place name, as it reads after "in": "Tokyo", "the UK", "Hong Kong". */
export function zonePlace(tz: string): string {
  const name = zoneName(tz)
  return name === 'UK' ? 'the UK' : name === 'HK' ? 'Hong Kong' : name
}

/**
 * A deadline: the reader's own time first, the trip's time in brackets, and "your" only when the two clocks differ.
 *   "Sun 10 Jan, 06:30" · "Sat 9 Jan, 21:30 your time (Sun 10 Jan, 06:30 in Tokyo)" · "Fri 20 Nov, 10:00 your time (19:00 in Tokyo)"
 * The year is added to a date that is not in the year of `now`. `{ always: true }` (emails) gives one time, the trip's, with its zone named.
 */
export function formatDeadline(
  instant: InstantInput | null | undefined,
  tripTz: string,
  opts: { viewerTz?: string; now?: InstantInput; always?: boolean } = {},
): string {
  const dt = toInstant(instant)
  if (!dt) return NO_DATE
  const nowAt = toInstant(opts.now ?? new Date()) ?? dt
  const on = (tz: string) => {
    const w = wallClock(dt, tz)
    const sameYear = parseYmd(todayInZone(nowAt, tz))?.y === parseYmd(w.date)?.y
    return { date: w.date, day: formatDay(w.date, { year: !sameYear }), time: formatTime(w.time) }
  }
  const there = on(tripTz)
  if (opts.always) return `${there.day}, ${there.time} (${zoneTimeLabel(tripTz)})`
  const viewerTz = opts.viewerTz ?? deviceZone()
  if (sameClock(dt, tripTz, viewerTz)) return `${there.day}, ${there.time}`
  const here = on(viewerTz)
  return `${here.day}, ${here.time} your time (${here.date === there.date ? there.time : `${there.day}, ${there.time}`} in ${zonePlace(tripTz)})`
}

/** An instant as a date only on the trip's calendar: "Fri 12 Dec" (the day a deadline falls on). */
export function formatInstantDay(instant: InstantInput | null | undefined, tz: string, opts: { year?: boolean } = {}): string {
  const dt = toInstant(instant)
  return dt ? formatDay(wallClock(dt, tz).date, opts) : NO_DATE
}

/**
 * How far a calendar date is from `today`, in words: "Today", "Tomorrow", "Yesterday", "In 5 days", "3 days ago". '' for an invalid date.
 * Pass the trip's `tripToday(...)` for trip dates, or `todayLocal()` for a date the person typed on their own device.
 */
export function formatRelativeDay(date: string | null | undefined, today: string): string {
  const n = date ? diffDays(today, date) : null
  if (n === null) return NO_DATE
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  return n > 0 ? `In ${n} days` : `${-n} days ago`
}

/** How far an instant is from `now`, in words: "Just now", "In 5 minutes", "In 3 hours", "2 days ago". Day-sized steps count whole 24-hour spans. */
export function formatRelative(instant: InstantInput | null | undefined, now: InstantInput = new Date()): string {
  const dt = toInstant(instant)
  const at = toInstant(now)
  if (!dt || !at) return NO_DATE
  const secs = Math.round((dt.getTime() - at.getTime()) / 1000)
  const abs = Math.abs(secs)
  if (abs < 45) return 'Just now'
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  let text: string
  if (abs < 90 * 60) text = unit(Math.max(1, Math.round(abs / 60)), 'minute')
  else if (abs < 36 * 3600) text = unit(Math.round(abs / 3600), 'hour')
  else text = unit(Math.round(abs / 86400), 'day')
  return secs > 0 ? `In ${text}` : `${text} ago`
}

/** "17:00" for an instant on the clock of `tz`. */
export function formatInstantTime(instant: InstantInput | null | undefined, tz: string): string {
  const dt = toInstant(instant)
  return dt ? formatTime(wallClock(dt, tz).time) : NO_DATE
}

/** "12 Dec 2026, 17:00" for an instant on the clock of `tz` (for lists: created, updated). Add the zone name only if the caller needs it. */
export function formatDateTime(instant: InstantInput | null | undefined, tz: string): string {
  const dt = toInstant(instant)
  if (!dt) return NO_DATE
  const p = zoneParts(dt, tz)
  return `${p.d} ${MONTHS_SHORT[p.m - 1]} ${p.y}, ${clockText(p.h, p.mi)}`
}
