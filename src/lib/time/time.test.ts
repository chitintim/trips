// Run under several process time zones to prove nothing here depends on the machine:
//   for tz in Asia/Hong_Kong America/Los_Angeles Pacific/Auckland UTC; do TZ=$tz npx vitest run src/lib/time; done
// The Deno twin (supabase/functions/_shared/time/time.test.ts) runs the same rows from cases.ts.
import { describe, expect, it } from 'vitest'
import {
  ADD_DAYS, DATE_RANGE, DAY_EDGES, DAY_TEXT, DEADLINE_TEXT, DIFF_DAYS, PLAN_TIME_TEXT, RELATIVE_DAY, RELATIVE_INSTANT, ZONE_PLACE, REPLY_BY, REPLY_BY_CLOSED,
  WALL, WALL_TO_INSTANT, WEEKDAYS, YMD_VALID,
} from './cases'
import {
  addDays, compareYmd, dayOfWeek, diffDays, formatYmd, isOverdue, isYmd, localDateToYmd, parseYmd, parseYmdOrThrow, ymdInRange, ymdToLocalDate,
} from './ymd'
import {
  DEFAULT_TRIP_ZONE, deviceZone, endOfDayInZone, formatOffset, fromZonedInput, isValidZone, sameClock, startOfDayInZone, toInstant, toZonedInput,
  todayInZone, wallClock, wallTimeToInstant, zoneName, zoneOffsetMinutes, zoneParts, zoneTimeLabel,
} from './zones'
import { CLOCK_STYLE, clockText } from './format'
import { todayLocal, tripToday, tripWallClock, tripZone } from './tripToday'
import { isReplyByClosed, replyByDate, replyByEndsAt, replyByInstant } from './replyBy'
import {
  formatDate, formatDateFull, formatDateLong, formatDateRange, formatDateShort, formatDateTime, formatDay, formatDeadline, zonePlace, formatInstantDay,
  formatInstantTime, formatMonthDay, formatMonthYear, formatPlanTime, formatRelative, formatRelativeDay, formatTime, formatTimeRange,
} from './format'

describe('ymd: calendar dates never touch a time zone', () => {
  it.each(YMD_VALID)('isYmd(%j) = %s', (s, want) => {
    expect(isYmd(s)).toBe(want)
    expect(parseYmd(s) !== null).toBe(want)
  })
  it('parses to numbers and back', () => {
    expect(parseYmd('2026-01-05')).toEqual({ y: 2026, m: 1, d: 5 })
    expect(formatYmd({ y: 2026, m: 1, d: 5 })).toBe('2026-01-05')
    expect(formatYmd({ y: 987, m: 3, d: 9 })).toBe('0987-03-09')
    expect(() => parseYmdOrThrow('2026-02-30')).toThrow()
    expect(parseYmd(null)).toBeNull()
    expect(parseYmd(undefined)).toBeNull()
  })
  it.each(ADD_DAYS)('addDays(%s, %i) = %s', (d, n, want) => expect(addDays(d, n)).toBe(want))
  it.each(DIFF_DAYS)('diffDays(%s, %s) = %i', (a, b, want) => {
    expect(diffDays(a, b)).toBe(want)
    expect(diffDays(b, a)).toBe(want === 0 ? 0 : -want)
  })
  it('invalid input gives null / unchanged, never NaN', () => {
    expect(diffDays('x', '2026-01-01')).toBeNull()
    expect(addDays('x', 3)).toBe('x')
    expect(dayOfWeek('x')).toBeNull()
    expect(ymdToLocalDate('2026-02-30')).toBeNull()
  })
  it.each(WEEKDAYS)('dayOfWeek(%s) = %i', (d, want) => expect(dayOfWeek(d)).toBe(want))
  it('compare, overdue and range', () => {
    expect(compareYmd('2026-01-01', '2026-01-02')).toBe(-1)
    expect(compareYmd('2026-01-02', '2026-01-02')).toBe(0)
    expect(isOverdue('2026-12-20', '2026-12-21')).toBe(true)
    expect(isOverdue('2026-12-21', '2026-12-21')).toBe(false) // due today is not overdue
    expect(isOverdue(null, '2026-12-21')).toBe(false)
    expect(isOverdue('garbage', '2026-12-21')).toBe(false)
    expect(ymdInRange('2026-01-05', '2026-01-05', '2026-01-07')).toBe(true)
    expect(ymdInRange('2026-01-08', '2026-01-05', '2026-01-07')).toBe(false)
  })
  it('a local-midnight Date round-trips to the same date in the process time zone (display only)', () => {
    for (const d of ['2026-01-05', '2026-03-29', '2026-10-25', '2026-03-08', '2026-11-01', '2026-09-27', '2028-02-29', '2026-12-31']) {
      const dt = ymdToLocalDate(d)!
      expect([dt.getFullYear(), dt.getMonth() + 1, dt.getDate()]).toEqual([Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10))])
      expect(localDateToYmd(dt)).toBe(d)
    }
  })
})

describe('zones: instants on the wall clock of a named zone', () => {
  it.each(WALL)('%s in %s is %s %s (offset %i)', (iso, tz, date, time, off) => {
    expect(todayInZone(iso, tz)).toBe(date)
    expect(wallClock(iso, tz)).toMatchObject({ date, time })
    expect(zoneOffsetMinutes(iso, tz)).toBe(off)
    expect(todayInZone(new Date(iso), tz)).toBe(date)
    expect(todayInZone(Date.parse(iso), tz)).toBe(date)
  })
  it.each(WALL_TO_INSTANT)('%s %s in %s is %s', (date, time, tz, iso) => {
    expect(wallTimeToInstant(date, time, tz)!.toISOString()).toBe(iso)
  })
  it('wall -> instant -> wall gives the same date and time back for every time that exists (including the repeated hour)', () => {
    for (const [, tz, date, time] of WALL) {
      const back = wallClock(wallTimeToInstant(date, time, tz)!, tz)
      expect(back).toMatchObject({ date, time })
    }
  })
  it.each(DAY_EDGES)('%s in %s runs %s to %s', (date, tz, first, last) => {
    expect(startOfDayInZone(date, tz)!.toISOString()).toBe(first)
    expect(endOfDayInZone(date, tz)!.toISOString()).toBe(last)
  })
  it('refuses a date-only string as an instant (that is the bug this module stops)', () => {
    expect(toInstant('2026-12-21')).toBeNull()
    expect(() => todayInZone('2026-12-21', 'Asia/Tokyo')).toThrow(RangeError)
    expect(toInstant('2026-12-21T00:00:00Z')).not.toBeNull()
    expect(toInstant('nonsense')).toBeNull()
    expect(toInstant(null)).toBeNull()
  })
  it('rejects unknown zones and bad times without throwing from the parsers', () => {
    expect(isValidZone('Asia/Tokyo')).toBe(true)
    expect(isValidZone('UTC')).toBe(true)
    expect(isValidZone('Mars/Olympus')).toBe(false)
    expect(isValidZone('')).toBe(false)
    expect(isValidZone(null)).toBe(false)
    expect(wallTimeToInstant('2026-12-21', '25:00', 'Asia/Tokyo')).toBeNull()
    expect(wallTimeToInstant('2026-12-21', '24:00', 'Asia/Tokyo')).toBeNull()
    expect(wallTimeToInstant('2026-02-30', '10:00', 'Asia/Tokyo')).toBeNull()
    expect(wallTimeToInstant('2026-12-21', '10:00', 'Mars/Olympus')).toBeNull()
    expect(() => zoneParts('2026-12-21T00:00:00Z', 'Mars/Olympus')).toThrow(RangeError)
  })
  it('the device zone is a real zone', () => {
    expect(isValidZone(deviceZone())).toBe(true)
    if (process.env.TZ) expect(deviceZone()).toBe(process.env.TZ)
  })
  it('datetime-local round trip is a no-op for an unchanged field, in the trip zone, wherever the viewer is', () => {
    const rows: Array<[string, string]> = [
      ['2026-12-12T09:00:00.000Z', 'Asia/Hong_Kong'], ['2026-12-12T09:00:00.000Z', 'Europe/London'], ['2026-07-12T16:00:00.000Z', 'Europe/London'],
      ['2026-12-13T01:00:00.000Z', 'America/Los_Angeles'], ['2026-12-12T00:00:00.000Z', 'Asia/Kathmandu'], ['2026-03-29T01:30:00.000Z', 'Europe/London'],
      ['2026-12-31T23:30:00.000Z', 'Pacific/Auckland'], ['2026-12-31T12:00:00.000Z', 'Pacific/Kiritimati'],
    ]
    for (const [iso, tz] of rows) {
      const field = toZonedInput(iso, tz)
      expect(field).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
      expect(fromZonedInput(field, tz)).toBe(iso)
    }
    expect(toZonedInput('2026-12-12T09:00:00Z', 'Asia/Hong_Kong')).toBe('2026-12-12T17:00')
    expect(fromZonedInput('2026-12-12T17:00', 'Asia/Hong_Kong')).toBe('2026-12-12T09:00:00.000Z')
    expect(fromZonedInput('2026-12-12 17:00:15', 'Asia/Hong_Kong')).toBe('2026-12-12T09:00:15.000Z')
    expect(toZonedInput(null, 'Asia/Hong_Kong')).toBe('')
    expect(fromZonedInput('', 'Asia/Hong_Kong')).toBeNull()
    expect(fromZonedInput('12/12/2026 17:00', 'Asia/Hong_Kong')).toBeNull()
  })
  it('sameClock compares offsets at that instant', () => {
    expect(sameClock('2026-12-12T09:00:00Z', 'Asia/Hong_Kong', 'Asia/Shanghai')).toBe(true)
    expect(sameClock('2026-12-12T09:00:00Z', 'Europe/London', 'Europe/Paris')).toBe(false)
    expect(sameClock('2026-12-12T09:00:00Z', 'Europe/London', 'Europe/London')).toBe(true)
    // London and Lisbon / Dublin keep the same clock all year, including across the clock changes
    expect(sameClock('2026-07-12T09:00:00Z', 'Europe/London', 'Europe/Lisbon')).toBe(true)
    expect(sameClock('2026-03-29T12:00:00Z', 'Europe/London', 'Europe/Dublin')).toBe(true)
    // London and Paris differ by an hour all year
    expect(sameClock('2026-03-29T12:00:00Z', 'Europe/London', 'Europe/Paris')).toBe(false)
  })
  it('names zones in plain words', () => {
    expect(zoneTimeLabel('Europe/London')).toBe('UK time')
    expect(zoneTimeLabel('Asia/Hong_Kong')).toBe('HK time')
    expect(zoneTimeLabel('Asia/Tokyo')).toBe('Tokyo time')
    expect(zoneTimeLabel('America/Argentina/Buenos_Aires')).toBe('Buenos Aires time')
    expect(zoneTimeLabel('America/Los_Angeles')).toBe('Los Angeles time')
    expect(zoneTimeLabel('UTC')).toBe('UTC')
    expect(zoneName('Etc/GMT+8')).toBe('UTC-8')
    expect(formatOffset(0)).toBe('UTC')
    expect(formatOffset(480)).toBe('UTC+8')
    expect(formatOffset(-300)).toBe('UTC-5')
    expect(formatOffset(330)).toBe('UTC+5:30')
  })
})

describe('trip today: one rule, whoever is looking', () => {
  it('uses the trip zone, falling back to London', () => {
    expect(tripZone({ time_zone: 'Asia/Tokyo' })).toBe('Asia/Tokyo')
    expect(tripZone({ time_zone: null })).toBe(DEFAULT_TRIP_ZONE)
    expect(tripZone({})).toBe('Europe/London')
    expect(tripZone(null)).toBe('Europe/London')
    expect(tripZone({ time_zone: 'Not/AZone' })).toBe('Europe/London')
    expect(tripZone({ time_zone: '' })).toBe('Europe/London')
  })
  it('the same instant is a different trip date in different trip zones', () => {
    const now = '2026-12-21T23:30:00Z'
    expect(tripToday({ time_zone: 'Asia/Hong_Kong' }, now)).toBe('2026-12-22')
    expect(tripToday({ time_zone: 'America/Los_Angeles' }, now)).toBe('2026-12-21')
    expect(tripToday({ time_zone: null }, now)).toBe('2026-12-21')
    expect(tripToday(null, '2026-06-21T23:30:00Z')).toBe('2026-06-22') // London in BST
    expect(tripWallClock({ time_zone: 'Asia/Tokyo' }, '2026-12-21T23:30:00Z')).toEqual({ date: '2026-12-22', time: '08:30', minutes: 510 })
  })
  it('a due date is overdue by the trip calendar, not the viewer\'s', () => {
    const tokyo = { time_zone: 'Asia/Tokyo' }
    // 23:30 on 21 Dec for a viewer in London is already 08:30 on 22 Dec in Tokyo
    const now = '2026-12-21T23:30:00Z'
    expect(isOverdue('2026-12-21', tripToday(tokyo, now))).toBe(true)
    expect(isOverdue('2026-12-21', tripToday({ time_zone: 'Europe/London' }, now))).toBe(false)
    expect(diffDays(tripToday(tokyo, now), '2026-12-25')).toBe(3)
  })
  it('todayLocal is the device date and agrees with the process time zone', () => {
    const now = new Date()
    expect(todayLocal(now)).toBe(todayInZone(now, deviceZone()))
    expect(todayLocal(new Date(2026, 11, 21, 0, 5))).toBe('2026-12-21')
    expect(todayLocal(new Date(2026, 11, 21, 23, 55))).toBe('2026-12-21')
  })
})

describe('reply-by: the end of a calendar day in the trip zone', () => {
  it.each(REPLY_BY)('%s in %s means %s and ends %s', (stored, tz, date, ends) => {
    expect(replyByDate(stored, tz)).toBe(date)
    expect(replyByEndsAt(stored, tz)!.toISOString()).toBe(ends)
  })
  it.each(REPLY_BY_CLOSED)('%s in %s at %s: closed = %s', (stored, tz, at, closed) => {
    expect(isReplyByClosed(stored, tz, at)).toBe(closed)
  })
  it('a legacy row and a new row for the same picked date end at the same moment', () => {
    for (const tz of ['Asia/Hong_Kong', 'Europe/London', 'America/Los_Angeles', 'Pacific/Auckland', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
      for (const date of ['2026-12-25', '2026-03-29', '2026-10-25', '2026-11-01', '2027-01-01']) {
        const legacy = `${date}T00:00:00.000Z`
        const fresh = replyByInstant(date, tz)!
        expect(replyByEndsAt(fresh, tz)!.getTime()).toBe(replyByEndsAt(legacy, tz)!.getTime())
        expect(replyByDate(fresh, tz)).toBe(date)
        expect(fresh.endsWith('T00:00:00.000Z')).toBe(false) // never confusable with a legacy row
      }
    }
  })
  it('no deadline is never closed', () => {
    expect(isReplyByClosed(null, 'Asia/Tokyo', '2030-01-01T00:00:00Z')).toBe(false)
    expect(replyByEndsAt(undefined, 'Asia/Tokyo')).toBeNull()
    expect(replyByDate('garbage', 'Asia/Tokyo')).toBeNull()
    expect(replyByInstant('2026-02-30', 'Asia/Tokyo')).toBeNull()
  })
})

describe('format: one set of words, en-GB', () => {
  it.each(DATE_RANGE)('formatDateRange(%j, %j) = %j', (a, b, want) => expect(formatDateRange(a, b)).toBe(want))
  it.each(DAY_TEXT)('%s reads %s and %s', (d, short, long) => {
    expect(formatDay(d)).toBe(short)
    expect(formatDateLong(d)).toBe(long)
  })
  it('the other date shapes', () => {
    expect(formatDate('2026-01-05')).toBe('5 Jan 2026')
    expect(formatDateShort('2026-01-05')).toBe('5 Jan')
    expect(formatDateFull('2026-01-05')).toBe('5 January 2026')
    expect(formatMonthDay('2026-01-05')).toBe('5 January')
    expect(formatMonthYear('2026-01-05')).toBe('January 2026')
    expect(formatDay('2026-01-05', { year: true })).toBe('Mon 5 Jan 2026')
    expect(formatDate(null)).toBe('')
    expect(formatDay('x')).toBe('')
  })
  it('a date prints the same in every process time zone (no Date parsing)', () => {
    expect(formatDateLong('2026-12-21')).toBe('Monday 21 December 2026')
  })
  it('plan times are shown as stored', () => {
    expect(formatTime('09:00:00')).toBe('09:00')
    expect(formatTime('9:00')).toBe('')
    expect(formatTime(null)).toBe('')
    expect(formatTimeRange('09:00:00', '11:30:00')).toBe('09:00–11:30')
    expect(formatTimeRange('09:00', null)).toBe('09:00')
    expect(formatTimeRange(null, null)).toBe('')
  })
  it.each(PLAN_TIME_TEXT)('plan time %j on %s in %s for a viewer in %s reads %j', (time, date, trip, viewer, want) => {
    expect(formatPlanTime(time, date, trip, viewer)).toBe(want)
  })
  it.each(DEADLINE_TEXT)('deadline %s in %s for a viewer in %s (now %s) reads %j', (iso, trip, viewer, now, want) => {
    expect(formatDeadline(iso, trip, { viewerTz: viewer, now })).toBe(want)
  })
  it.each(ZONE_PLACE)('the place for %s is %s', (tz, place) => {
    expect(zonePlace(tz)).toBe(place)
  })
  it('a deadline can always name its zone (email)', () => {
    expect(formatDeadline('2026-12-12T09:00:00Z', 'Asia/Hong_Kong', { viewerTz: 'Asia/Hong_Kong', always: true, now: '2026-11-16T12:00:00Z' })).toBe('Sat 12 Dec, 17:00 (HK time)')
    expect(formatDeadline(null, 'Asia/Hong_Kong')).toBe('')
  })
  it.each(RELATIVE_DAY)('%s from %s reads %j', (d, today, want) => expect(formatRelativeDay(d, today)).toBe(want))
  it.each(RELATIVE_INSTANT)('%s from %s reads %j', (iso, now, want) => expect(formatRelative(iso, now)).toBe(want))
  it('instants as day / time / date-time on a named clock', () => {
    expect(formatInstantDay('2026-12-12T17:00:00Z', 'Asia/Hong_Kong')).toBe('Sun 13 Dec')
    expect(formatInstantTime('2026-12-12T17:00:00Z', 'Asia/Hong_Kong')).toBe('01:00')
    expect(formatDateTime('2026-12-12T17:00:00Z', 'Europe/London')).toBe('12 Dec 2026, 17:00')
    expect(formatDateTime('2026-09-12T17:00:00Z', 'Europe/London')).toBe('12 Sep 2026, 18:00')
  })
})

describe('the clock switch', () => {
  it('writes every time in one style, chosen in one place', () => {
    expect(CLOCK_STYLE).toBe('24h')
    expect([clockText(0, 5), clockText(9, 0), clockText(17, 30)]).toEqual(['00:05', '09:00', '17:30'])
    expect([clockText(0, 5, '12h'), clockText(9, 0, '12h'), clockText(12, 0, '12h'), clockText(17, 30, '12h')]).toEqual(['12:05 am', '9:00 am', '12:00 pm', '5:30 pm'])
  })
})
