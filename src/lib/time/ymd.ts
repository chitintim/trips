// Calendar dates ("2026-01-05") and nothing else. Pure, no Intl, no time zone, no `Date` parsing of strings.
//
// A calendar date is a label for a day ("the trip starts on 5 January"), not a moment. It is stored as a YYYY-MM-DD string
// (Postgres `date`) and it is ALWAYS handled as a string or as the three numbers { y, m, d }. It must never go through
// `new Date('2026-01-05')`: JavaScript reads that as midnight UTC, which is the evening before in New York and Los Angeles.
// All day arithmetic here goes through whole-day numbers (days since 1970-01-01), so it cannot be moved by a time zone or by
// daylight saving. A twin of this file lives in supabase/functions/_shared/time/ (kept identical by scripts/check-contract-drift.mjs).
// The model is written up in docs/TIME.md.

export interface Ymd { y: number; m: number; d: number }

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 86_400_000

/** Days in a month of a year (month 1 to 12). */
export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** The numbers of a YYYY-MM-DD string, or null if it is not a real calendar date ("2026-02-30", "2026-1-5", an ISO timestamp, "" all give null). */
export function parseYmd(s: string | null | undefined): Ymd | null {
  if (typeof s !== 'string') return null
  const mt = YMD_RE.exec(s)
  if (!mt) return null
  const y = Number(mt[1])
  const m = Number(mt[2])
  const d = Number(mt[3])
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null
  return { y, m, d }
}

/** True when `s` is a real YYYY-MM-DD calendar date. */
export function isYmd(s: unknown): s is string {
  return typeof s === 'string' && parseYmd(s) !== null
}

/** Like parseYmd, but throws (for code that has already validated its input and wants a typed value). */
export function parseYmdOrThrow(s: string): Ymd {
  const p = parseYmd(s)
  if (!p) throw new Error(`Not a calendar date (YYYY-MM-DD): ${String(s)}`)
  return p
}

/** { y, m, d } to "YYYY-MM-DD". */
export function formatYmd(p: Ymd): string {
  return `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

/** Whole days since 1970-01-01 of a calendar date (null if invalid). The one place day numbers are made. */
export function ymdToDayNumber(s: string): number | null {
  const p = parseYmd(s)
  return p ? Math.round(Date.UTC(p.y, p.m - 1, p.d) / DAY_MS) : null
}

/** The calendar date of a whole-day number (the inverse of ymdToDayNumber). */
export function dayNumberToYmd(n: number): string {
  const dt = new Date(n * DAY_MS)
  return formatYmd({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() })
}

/** A date plus `n` days (n may be negative). An invalid input is returned unchanged, never NaN. */
export function addDays(s: string, n: number): string {
  const dn = ymdToDayNumber(s)
  return dn === null ? s : dayNumberToYmd(dn + n)
}

/** Whole days from `from` to `to` (positive when `to` is later). null if either is not a calendar date. */
export function diffDays(from: string, to: string): number | null {
  const a = ymdToDayNumber(from)
  const b = ymdToDayNumber(to)
  return a === null || b === null ? null : b - a
}

/** -1, 0 or 1; valid YYYY-MM-DD strings compare correctly as plain strings, so this is only a readable name for it. */
export function compareYmd(a: string, b: string): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0
}

/** True when `due` is strictly before `today`: a to-do due today is not yet overdue. */
export function isOverdue(due: string | null | undefined, today: string): boolean {
  return isYmd(due) && isYmd(today) && due < today
}

/** Day of the week of a calendar date: 0 = Sunday ... 6 = Saturday (null if invalid). */
export function dayOfWeek(s: string): number | null {
  const dn = ymdToDayNumber(s)
  // 1970-01-01 was a Thursday (4)
  return dn === null ? null : (((dn + 4) % 7) + 7) % 7
}

/**
 * A Date at LOCAL midnight of that calendar date, for handing to a date picker or `toLocaleDateString` ONLY.
 * Never compare it with an instant and never send it to the server: use the string for that. null if invalid.
 */
export function ymdToLocalDate(s: string): Date | null {
  const p = parseYmd(s)
  return p ? new Date(p.y, p.m - 1, p.d) : null
}

/** The device's calendar date of a Date as YYYY-MM-DD (the inverse of ymdToLocalDate). */
export function localDateToYmd(dt: Date): string {
  return formatYmd({ y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() })
}

/** Is `s` between `start` and `end`, both included? Any invalid argument gives false. */
export function ymdInRange(s: string, start: string, end: string): boolean {
  return isYmd(s) && isYmd(start) && isYmd(end) && s >= start && s <= end
}
