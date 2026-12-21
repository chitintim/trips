// The Deno twin of src/lib/time/time.test.ts: the SAME rows (cases.ts), run by the edge runtime.
// Run under several process time zones to prove nothing depends on the machine:
//   for tz in Asia/Hong_Kong America/Los_Angeles Pacific/Auckland UTC; do TZ=$tz npx -y deno test --no-lock --allow-read --allow-env --node-modules-dir=none supabase/functions/_shared/time; done
import { assertEquals, assertThrows } from 'jsr:@std/assert@1'
import {
  ADD_DAYS, DATE_RANGE, DAY_EDGES, DAY_TEXT, DEADLINE_TEXT, DIFF_DAYS, PLAN_TIME_TEXT, RELATIVE_DAY, RELATIVE_INSTANT, REPLY_BY, REPLY_BY_CLOSED,
  WALL, WALL_TO_INSTANT, WEEKDAYS, YMD_VALID,
} from './cases.ts'
import { addDays, dayOfWeek, diffDays, isOverdue, isYmd, parseYmd } from './ymd.ts'
import {
  endOfDayInZone, fromZonedInput, isValidZone, sameClock, startOfDayInZone, toInstant, toZonedInput, todayInZone, wallClock, wallTimeToInstant,
  zoneOffsetMinutes, zoneParts, zoneTimeLabel,
} from './zones.ts'
import { todayLocal, tripToday, tripZone } from './tripToday.ts'
import { isReplyByClosed, replyByDate, replyByEndsAt, replyByInstant } from './replyBy.ts'
import { formatDateLong, formatDateRange, formatDay, formatDeadline, formatPlanTime, formatRelative, formatRelativeDay } from './format.ts'

Deno.test('time parity: calendar dates', () => {
  for (const [s, want] of YMD_VALID) { assertEquals(isYmd(s), want, s); assertEquals(parseYmd(s) !== null, want, s) }
  for (const [d, n, want] of ADD_DAYS) assertEquals(addDays(d, n), want, `${d}+${n}`)
  for (const [a, b, want] of DIFF_DAYS) { assertEquals(diffDays(a, b), want, `${a}..${b}`); assertEquals(diffDays(b, a) === 0 ? 0 : diffDays(b, a), want === 0 ? 0 : -want) }
  for (const [d, want] of WEEKDAYS) assertEquals(dayOfWeek(d), want, d)
  assertEquals(isOverdue('2026-12-21', '2026-12-21'), false)
  assertEquals(isOverdue('2026-12-20', '2026-12-21'), true)
})

Deno.test('time parity: instants on a named clock', () => {
  for (const [iso, tz, date, time, off] of WALL) {
    assertEquals(todayInZone(iso, tz), date, `${iso} ${tz}`)
    assertEquals(wallClock(iso, tz).time, time, `${iso} ${tz}`)
    assertEquals(zoneOffsetMinutes(iso, tz), off, `${iso} ${tz}`)
    const back = wallClock(wallTimeToInstant(date, time, tz)!, tz)
    assertEquals([back.date, back.time], [date, time], `round trip ${iso} ${tz}`)
  }
  for (const [date, time, tz, iso] of WALL_TO_INSTANT) assertEquals(wallTimeToInstant(date, time, tz)!.toISOString(), iso, `${date} ${time} ${tz}`)
  for (const [date, tz, first, last] of DAY_EDGES) {
    assertEquals(startOfDayInZone(date, tz)!.toISOString(), first, `${date} ${tz} start`)
    assertEquals(endOfDayInZone(date, tz)!.toISOString(), last, `${date} ${tz} end`)
  }
  assertEquals(toInstant('2026-12-21'), null)
  assertThrows(() => todayInZone('2026-12-21', 'Asia/Tokyo'), RangeError)
  assertThrows(() => zoneParts('2026-12-21T00:00:00Z', 'Mars/Olympus'), RangeError)
  assertEquals(isValidZone('Mars/Olympus'), false)
  assertEquals(sameClock('2026-12-12T09:00:00Z', 'Asia/Hong_Kong', 'Asia/Shanghai'), true)
  assertEquals(zoneTimeLabel('Asia/Tokyo'), 'Tokyo time')
  const field = toZonedInput('2026-12-12T09:00:00.000Z', 'Asia/Hong_Kong')
  assertEquals(field, '2026-12-12T17:00')
  assertEquals(fromZonedInput(field, 'Asia/Hong_Kong'), '2026-12-12T09:00:00.000Z')
})

Deno.test('time parity: trip today and reply-by (same answer for every viewer)', () => {
  assertEquals(tripZone({ time_zone: null }), 'Europe/London')
  assertEquals(tripZone({ time_zone: 'Not/AZone' }), 'Europe/London')
  assertEquals(tripToday({ time_zone: 'Asia/Hong_Kong' }, '2026-12-21T23:30:00Z'), '2026-12-22')
  assertEquals(tripToday(null, '2026-12-21T23:30:00Z'), '2026-12-21')
  assertEquals(todayLocal(new Date(2026, 11, 21, 23, 55)), '2026-12-21')
  for (const [stored, tz, date, ends] of REPLY_BY) {
    assertEquals(replyByDate(stored, tz), date, `${stored} ${tz}`)
    assertEquals(replyByEndsAt(stored, tz)!.toISOString(), ends, `${stored} ${tz}`)
  }
  for (const [stored, tz, at, closed] of REPLY_BY_CLOSED) assertEquals(isReplyByClosed(stored, tz, at), closed, `${stored} ${tz} ${at}`)
  for (const tz of ['Asia/Hong_Kong', 'Europe/London', 'America/Los_Angeles', 'Pacific/Auckland']) {
    for (const date of ['2026-12-25', '2026-03-29', '2026-10-25']) {
      assertEquals(replyByEndsAt(replyByInstant(date, tz), tz)!.getTime(), replyByEndsAt(`${date}T00:00:00.000Z`, tz)!.getTime(), `${tz} ${date}`)
    }
  }
})

Deno.test('time parity: display text', () => {
  for (const [a, b, want] of DATE_RANGE) assertEquals(formatDateRange(a, b), want)
  for (const [d, short, long] of DAY_TEXT) { assertEquals(formatDay(d), short); assertEquals(formatDateLong(d), long) }
  for (const [d, today, want] of RELATIVE_DAY) assertEquals(formatRelativeDay(d, today), want)
  for (const [iso, now, want] of RELATIVE_INSTANT) assertEquals(formatRelative(iso, now), want)
  for (const [iso, trip, viewer, now, want] of DEADLINE_TEXT) assertEquals(formatDeadline(iso, trip, { viewerTz: viewer, now }), want)
  for (const [time, date, trip, viewer, want] of PLAN_TIME_TEXT) assertEquals(formatPlanTime(time, date, trip, viewer), want)
})
