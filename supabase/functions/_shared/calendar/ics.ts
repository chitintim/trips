// A writer for the part of iCalendar (RFC 5545) the calendar feed uses: https://www.rfc-editor.org/rfc/rfc5545
//   - lines end CRLF and are folded at 75 octets without splitting a UTF-8 character (3.1);
//   - TEXT values escape backslash, semicolon, comma and newline (3.3.11);
//   - every TZID used has its VTIMEZONE component (3.6.5: "MUST be specified for each unique TZID"), written as one observance per real clock change.
import { zoneOffsetMinutes } from '../time/zones.ts'

export function escapeText(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, '\n')
    // deno-lint-ignore no-control-regex
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
}

const encoder = new TextEncoder()

/** One content line folded to at most 75 octets per physical line (continuations start with a space, which counts). */
export function foldLine(line: string): string {
  let out = ''
  let size = 0
  for (const ch of line) {
    const n = encoder.encode(ch).length
    if (size + n > 75) {
      out += '\r\n '
      size = 1
    }
    out += ch
    size += n
  }
  return out
}

/** "2027-01-11" -> "20270111" */
export const icsDate = (ymd: string): string => ymd.replace(/-/g, '')

/** "2027-01-11" + "09:05[:00]" -> "20270111T090500" (a wall-clock time; the zone goes in TZID) */
export const icsLocal = (date: string, time: string): string => `${icsDate(date)}T${time.slice(0, 2)}${time.slice(3, 5)}00`

/** An instant in UTC form, "20270111T000500Z". */
export function icsUtc(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '')
}

function offsetText(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(Math.round(minutes))
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}${String(abs % 60).padStart(2, '0')}`
}

/** Local wall time, in the offset in force BEFORE the change, of the instant `ms` (what DTSTART of an observance means). */
function localStamp(ms: number, offsetMinutes: number): string {
  return icsUtc(ms + offsetMinutes * 60_000).slice(0, -1)
}

const DAY = 86_400_000

/** VTIMEZONE lines for `tz`, covering the years `fromYear`..`toYear` (inclusive). */
export function vtimezone(tz: string, fromYear: number, toYear: number): string[] {
  const start = Date.UTC(fromYear, 0, 1)
  const end = Date.UTC(toYear + 1, 0, 1)
  const transitions: Array<{ at: number; from: number; to: number }> = []
  let prev = zoneOffsetMinutes(start, tz)
  for (let t = start; t < end; t += DAY) {
    const next = zoneOffsetMinutes(t + DAY, tz)
    if (next !== prev) {
      // bisect to the first minute with the new offset
      let lo = t
      let hi = t + DAY
      while (hi - lo > 60_000) {
        const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000
        if (zoneOffsetMinutes(mid, tz) === prev) lo = mid
        else hi = mid
      }
      transitions.push({ at: hi, from: prev, to: next })
      prev = next
    }
  }
  const lines = ['BEGIN:VTIMEZONE', `TZID:${tz}`]
  const observance = (kind: 'STANDARD' | 'DAYLIGHT', dtstart: string, from: number, to: number) => {
    lines.push(`BEGIN:${kind}`, `DTSTART:${dtstart}`, `TZOFFSETFROM:${offsetText(from)}`, `TZOFFSETTO:${offsetText(to)}`, `END:${kind}`)
  }
  const first = zoneOffsetMinutes(start, tz)
  // the offset in force at the start of the range (also the whole answer for a zone without clock changes)
  observance('STANDARD', '19700101T000000', first, first)
  for (const c of transitions) observance(c.to > c.from ? 'DAYLIGHT' : 'STANDARD', localStamp(c.at, c.from), c.from, c.to)
  lines.push('END:VTIMEZONE')
  return lines
}
