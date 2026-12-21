// Instants (a moment in real time: timestamptz, Date) read and written as WALL-CLOCK time in a NAMED zone (an IANA name such as "Asia/Tokyo").
// Everything here takes the zone as an argument. Nothing reads the process / device time zone except `deviceZone()`, so the same call gives the
// same answer on a laptop in Hong Kong, a phone in Los Angeles and an edge function in UTC. Built on Intl.DateTimeFormat (numeric parts only,
// never locale text), which carries the daylight-saving rules. A twin of this file lives in supabase/functions/_shared/time/. See docs/TIME.md.
import { addDays, formatYmd, parseYmd } from './ymd.ts'

/** The zone used when a trip has none stored (every trip before the wizard sets one): the app's home. */
export const DEFAULT_TRIP_ZONE = 'Europe/London'

const DAY_MS = 86_400_000

/** What an "instant" argument may be: a Date, epoch milliseconds, or an ISO timestamp WITH an offset ("2026-12-12T09:00:00Z", "...+00:00"). */
export type InstantInput = Date | number | string

/**
 * A Date for an instant, or null. A date-only string ("2026-12-12") is refused: it is a calendar date, not a moment, and reading it as one is
 * exactly the bug this module exists to stop.
 */
export function toInstant(v: InstantInput | null | undefined): Date | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const dt = v instanceof Date ? new Date(v.getTime()) : new Date(v)
  return Number.isNaN(dt.getTime()) ? null : dt
}

const formatters = new Map<string, Intl.DateTimeFormat | null>()

function formatterFor(tz: string): Intl.DateTimeFormat | null {
  let f = formatters.get(tz)
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      })
    } catch {
      f = null
    }
    formatters.set(tz, f)
  }
  return f
}

/** True when `tz` is an IANA zone name this runtime knows. */
export function isValidZone(tz: unknown): tz is string {
  return typeof tz === 'string' && tz.length > 0 && formatterFor(tz) !== null
}

/** The zone of the device (the viewer), or 'UTC' if the runtime will not say. */
export function deviceZone(): string {
  try {
    const z = new Intl.DateTimeFormat().resolvedOptions().timeZone
    return isValidZone(z) ? z : 'UTC'
  } catch {
    return 'UTC'
  }
}

export interface ZoneParts { y: number; m: number; d: number; h: number; mi: number; s: number }

/** The wall-clock reading in `tz` at an instant. Throws RangeError for an unknown zone and for an invalid instant. */
export function zoneParts(instant: InstantInput, tz: string): ZoneParts {
  const dt = toInstant(instant)
  if (!dt) throw new RangeError(`Not an instant: ${String(instant)}`)
  const f = formatterFor(tz)
  if (!f) throw new RangeError(`Unknown time zone: ${String(tz)}`)
  const out: Record<string, number> = {}
  for (const p of f.formatToParts(dt)) if (p.type !== 'literal') out[p.type] = Number(p.value)
  return { y: out.year, m: out.month, d: out.day, h: out.hour, mi: out.minute, s: out.second }
}

/** Offset of `tz` from UTC at an instant, in milliseconds (positive east of Greenwich). Whole seconds only; sub-second parts of the instant are ignored. */
export function zoneOffsetMs(instant: InstantInput, tz: string): number {
  const dt = toInstant(instant)
  if (!dt) throw new RangeError(`Not an instant: ${String(instant)}`)
  const p = zoneParts(dt, tz)
  const t = dt.getTime()
  const whole = t - (((t % 1000) + 1000) % 1000)
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - whole
}

/** Offset of `tz` from UTC at an instant, in minutes. */
export function zoneOffsetMinutes(instant: InstantInput, tz: string): number {
  return zoneOffsetMs(instant, tz) / 60_000
}

/** "UTC+8", "UTC-5", "UTC+5:30", "UTC" for an offset in minutes. */
export function formatOffset(minutes: number): string {
  if (minutes === 0) return 'UTC'
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  const h = Math.floor(abs / 60)
  const m = Math.round(abs % 60)
  return `UTC${sign}${h}${m ? ':' + String(m).padStart(2, '0') : ''}`
}

/** The calendar date in `tz` at this instant, as YYYY-MM-DD. This is "today" for that zone. */
export function todayInZone(now: InstantInput, tz: string): string {
  const p = zoneParts(now, tz)
  return formatYmd({ y: p.y, m: p.m, d: p.d })
}

/** The wall clock in `tz` at this instant: { date: 'YYYY-MM-DD', time: 'HH:mm', minutes: minutes since midnight }. */
export function wallClock(now: InstantInput, tz: string): { date: string; time: string; minutes: number } {
  const p = zoneParts(now, tz)
  return {
    date: formatYmd({ y: p.y, m: p.m, d: p.d }),
    time: `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`,
    minutes: p.h * 60 + p.mi,
  }
}

const TIME_RE = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/

/** Hours, minutes and seconds of "HH:mm" or "HH:mm:ss" (a Postgres `time`), or null. 24:00 is not accepted. */
export function parseTime(s: string | null | undefined): { h: number; mi: number; s: number } | null {
  if (typeof s !== 'string') return null
  const mt = TIME_RE.exec(s)
  if (!mt) return null
  const h = Number(mt[1])
  const mi = Number(mt[2])
  const sec = mt[3] === undefined ? 0 : Number(mt[3])
  if (h > 23 || mi > 59 || sec > 59) return null
  return { h, mi, s: sec }
}

/**
 * The instant at which the clock in `tz` reads `date` `time`. Daylight-saving edges follow the same rule as JavaScript's own Date:
 *  - a wall time that does not exist (the clocks jumped forward over it) moves forward by the length of the jump (02:30 becomes 03:30);
 *  - a wall time that happens twice (the clocks went back) is the FIRST of the two.
 * null if the date, the time or the zone is invalid.
 */
export function wallTimeToInstant(date: string, time: string, tz: string): Date | null {
  const p = parseYmd(date)
  const t = parseTime(time)
  if (!p || !t || !isValidZone(tz)) return null
  const guess = Date.UTC(p.y, p.m - 1, p.d, t.h, t.mi, t.s)
  const before = zoneOffsetMs(guess - DAY_MS, tz)
  const after = zoneOffsetMs(guess + DAY_MS, tz)
  const valid = [...new Set([before, after])].map((o) => guess - o).filter((c) => zoneOffsetMs(c, tz) === guess - c)
  const at = valid.length > 0 ? Math.min(...valid) : guess - before
  return new Date(at)
}

/** The first instant of a calendar day in `tz` (usually 00:00; a zone whose clocks skip midnight starts the day at the first moment that exists). */
export function startOfDayInZone(date: string, tz: string): Date | null {
  return wallTimeToInstant(date, '00:00:00', tz)
}

/** The last millisecond of a calendar day in `tz`: the instant a "by the end of that date" deadline expires. */
export function endOfDayInZone(date: string, tz: string): Date | null {
  if (!parseYmd(date)) return null
  const next = startOfDayInZone(addDays(date, 1), tz)
  return next ? new Date(next.getTime() - 1) : null
}

/**
 * A `<input type="datetime-local">` value ("2026-12-12T17:00") showing an instant on the clock of `tz`. '' for no value or an invalid one.
 * Write the same field back with fromZonedInput and the same zone: untouched, the round trip returns the same instant.
 */
export function toZonedInput(instant: InstantInput | null | undefined, tz: string): string {
  const dt = toInstant(instant)
  if (!dt || !isValidZone(tz)) return ''
  const w = wallClock(dt, tz)
  return `${w.date}T${w.time}`
}

/** The ISO instant (UTC, "...Z") for a datetime-local value read on the clock of `tz`. null for '' or an invalid value. */
export function fromZonedInput(value: string | null | undefined, tz: string): string | null {
  if (typeof value !== 'string') return null
  const mt = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)$/.exec(value.trim())
  if (!mt) return null
  const dt = wallTimeToInstant(mt[1], mt[2], tz)
  return dt ? dt.toISOString() : null
}

/** Do two zones show the same clock at this instant (same offset)? Different names with the same offset count as the same. */
export function sameClock(instant: InstantInput, tzA: string, tzB: string): boolean {
  return tzA === tzB || zoneOffsetMs(instant, tzA) === zoneOffsetMs(instant, tzB)
}

const FRIENDLY_NAMES: Record<string, string> = {
  'Europe/London': 'UK',
  'Asia/Hong_Kong': 'HK',
  'America/New_York': 'New York',
  'America/Los_Angeles': 'Los Angeles',
  'Asia/Kolkata': 'India',
  'Asia/Calcutta': 'India',
}

/** A short plain name for a zone: "UK", "HK", "Tokyo", "Buenos Aires". Falls back to the city part of the IANA name. */
export function zoneName(tz: string): string {
  if (tz === 'UTC' || tz === 'Etc/UTC' || tz === 'GMT' || tz === 'Etc/GMT') return 'UTC'
  const friendly = FRIENDLY_NAMES[tz]
  if (friendly) return friendly
  const etc = /^Etc\/GMT([+-])(\d{1,2})$/.exec(tz)
  if (etc) return `UTC${etc[1] === '+' ? '-' : '+'}${Number(etc[2])}`
  const city = tz.split('/').pop() ?? tz
  return city.replace(/_/g, ' ')
}

/** The label put after a time that is not on the viewer's clock: "Tokyo time", "UK time", "HK time"; just "UTC" for UTC. */
export function zoneTimeLabel(tz: string): string {
  const n = zoneName(tz)
  return n === 'UTC' || n.startsWith('UTC') ? n : `${n} time`
}
