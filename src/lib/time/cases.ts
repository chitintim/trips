// Table-driven cases for the time model. Pure data (no imports) so the SAME rows run in vitest (src/lib/time/time.test.ts) and in Deno
// (supabase/functions/_shared/time/time.test.ts), under any process TZ: every expected value below is independent of the machine's time zone.
// Expected values were cross-checked against Python's zoneinfo (tzdata), not against this library.

/** [calendar date, whole days to add, expected] */
export const ADD_DAYS: Array<[string, number, string]> = [
  ['2026-01-31', 1, '2026-02-01'],
  ['2026-12-31', 1, '2027-01-01'],
  ['2028-02-28', 1, '2028-02-29'], // leap year
  ['2026-02-28', 1, '2026-03-01'],
  ['2027-01-01', -1, '2026-12-31'],
  ['2026-03-29', 0, '2026-03-29'],
  ['2026-03-29', 365, '2027-03-29'],
  ['2026-10-25', -7, '2026-10-18'],
]

/** [from, to, expected whole days from -> to] */
export const DIFF_DAYS: Array<[string, string, number]> = [
  ['2026-03-28', '2026-03-30', 2], // spans the UK clocks going forward: still exactly 2 days
  ['2026-10-24', '2026-10-26', 2], // spans the UK clocks going back
  ['2026-03-07', '2026-03-09', 2], // US clocks forward
  ['2026-11-01', '2026-11-01', 0],
  ['2026-12-31', '2027-01-01', 1],
  ['2027-01-01', '2026-12-31', -1],
  ['2026-01-01', '2027-01-01', 365],
  ['2028-01-01', '2029-01-01', 366],
]

/** [string, is it a calendar date] */
export const YMD_VALID: Array<[string, boolean]> = [
  ['2026-01-05', true],
  ['2028-02-29', true],
  ['2026-02-29', false],
  ['2026-02-30', false],
  ['2026-13-01', false],
  ['2026-00-10', false],
  ['2026-1-5', false],
  ['2026-01-05T00:00:00Z', false], // an instant is not a calendar date
  ['', false],
  ['not a date', false],
]

/** [calendar date, weekday 0 = Sunday] */
export const WEEKDAYS: Array<[string, number]> = [
  ['2026-01-05', 1],
  ['2026-12-21', 1],
  ['2026-12-25', 5],
  ['2000-01-01', 6],
  ['1970-01-01', 4],
  ['2026-03-29', 0],
]

/** [instant (ISO), zone, calendar date there, wall clock "HH:mm" there, offset minutes] */
export const WALL: Array<[string, string, string, string, number]> = [
  ['2026-12-21T23:30:00Z', 'Asia/Hong_Kong', '2026-12-22', '07:30', 480],
  ['2026-12-21T23:30:00Z', 'Europe/London', '2026-12-21', '23:30', 0],
  ['2026-12-21T23:30:00Z', 'America/Los_Angeles', '2026-12-21', '15:30', -480],
  ['2026-12-21T23:30:00Z', 'Pacific/Auckland', '2026-12-22', '12:30', 780],
  ['2026-06-21T23:30:00Z', 'Europe/London', '2026-06-22', '00:30', 60], // BST: already tomorrow
  ['2026-06-21T23:30:00Z', 'America/Los_Angeles', '2026-06-21', '16:30', -420],
  ['2026-06-21T23:30:00Z', 'Pacific/Auckland', '2026-06-22', '11:30', 720], // NZST in June
  ['2026-12-21T23:30:00Z', 'Asia/Kolkata', '2026-12-22', '05:00', 330], // half-hour offset
  ['2026-12-21T23:30:00Z', 'Asia/Kathmandu', '2026-12-22', '05:15', 345], // quarter-hour offset
  ['2026-12-31T12:00:00Z', 'Pacific/Kiritimati', '2027-01-01', '02:00', 840], // UTC+14, the first place into a new year
  ['2026-12-31T12:00:00Z', 'Pacific/Pago_Pago', '2026-12-31', '01:00', -660], // UTC-11, the last
  ['2026-12-31T12:00:00Z', 'Etc/GMT+12', '2026-12-31', '00:00', -720], // UTC-12, "Baker Island time"
  // The International Date Line, crossed by Samoa on 2011-12-30: that local day never happened.
  ['2011-12-30T09:59:59Z', 'Pacific/Apia', '2011-12-29', '23:59', -600],
  ['2011-12-30T10:00:00Z', 'Pacific/Apia', '2011-12-31', '00:00', 840],
  // clocks going forward / back exactly at the edge
  ['2026-03-29T00:59:59Z', 'Europe/London', '2026-03-29', '00:59', 0],
  ['2026-03-29T01:00:00Z', 'Europe/London', '2026-03-29', '02:00', 60],
  ['2026-10-25T00:59:59Z', 'Europe/London', '2026-10-25', '01:59', 60],
  ['2026-10-25T01:00:00Z', 'Europe/London', '2026-10-25', '01:00', 0],
  ['2026-03-08T09:59:59Z', 'America/Los_Angeles', '2026-03-08', '01:59', -480],
  ['2026-03-08T10:00:00Z', 'America/Los_Angeles', '2026-03-08', '03:00', -420],
  ['2026-11-01T08:59:59Z', 'America/Los_Angeles', '2026-11-01', '01:59', -420],
  ['2026-11-01T09:00:00Z', 'America/Los_Angeles', '2026-11-01', '01:00', -480],
  ['2026-09-26T13:59:59Z', 'Pacific/Auckland', '2026-09-27', '01:59', 720],
  ['2026-09-26T14:00:00Z', 'Pacific/Auckland', '2026-09-27', '03:00', 780],
  ['2026-04-04T13:59:59Z', 'Pacific/Auckland', '2026-04-05', '02:59', 780],
  ['2026-04-04T14:00:00Z', 'Pacific/Auckland', '2026-04-05', '02:00', 720],
]

/** [calendar date, wall time, zone, the instant (ISO) it is] : including the two daylight-saving edge rules */
export const WALL_TO_INSTANT: Array<[string, string, string, string]> = [
  ['2026-12-12', '17:00', 'Asia/Hong_Kong', '2026-12-12T09:00:00.000Z'],
  ['2026-12-12', '17:00', 'Europe/London', '2026-12-12T17:00:00.000Z'],
  ['2026-07-12', '17:00', 'Europe/London', '2026-07-12T16:00:00.000Z'],
  ['2026-12-12', '17:00', 'America/Los_Angeles', '2026-12-13T01:00:00.000Z'],
  ['2026-12-12', '17:00:30', 'Asia/Tokyo', '2026-12-12T08:00:30.000Z'],
  ['2026-12-12', '05:45', 'Asia/Kathmandu', '2026-12-12T00:00:00.000Z'],
  // does not exist: clocks jump forward over it, so it moves forward by the length of the jump
  ['2026-03-29', '01:30', 'Europe/London', '2026-03-29T01:30:00.000Z'], // = 02:30 BST
  ['2026-03-08', '02:30', 'America/Los_Angeles', '2026-03-08T10:30:00.000Z'], // = 03:30 PDT
  ['2026-09-27', '02:30', 'Pacific/Auckland', '2026-09-26T14:30:00.000Z'], // = 03:30 NZDT
  // happens twice: the first one
  ['2026-10-25', '01:30', 'Europe/London', '2026-10-25T00:30:00.000Z'], // BST one, not 01:30Z
  ['2026-11-01', '01:30', 'America/Los_Angeles', '2026-11-01T08:30:00.000Z'], // PDT one
  ['2026-04-05', '02:30', 'Pacific/Auckland', '2026-04-04T13:30:00.000Z'], // NZDT one
  // either side of the repeat are unambiguous
  ['2026-10-25', '00:30', 'Europe/London', '2026-10-24T23:30:00.000Z'],
  ['2026-10-25', '02:30', 'Europe/London', '2026-10-25T02:30:00.000Z'],
  // a whole local day that never happened (Samoa, 2011-12-30) moves forward by 24 hours
  ['2011-12-30', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00.000Z'],
  ['2011-12-29', '12:00', 'Pacific/Apia', '2011-12-29T22:00:00.000Z'],
  ['2011-12-31', '12:00', 'Pacific/Apia', '2011-12-30T22:00:00.000Z'],
]

/** [calendar date, zone, first instant of the day, last millisecond of the day] */
export const DAY_EDGES: Array<[string, string, string, string]> = [
  ['2026-12-25', 'Asia/Hong_Kong', '2026-12-24T16:00:00.000Z', '2026-12-25T15:59:59.999Z'],
  ['2026-12-25', 'Europe/London', '2026-12-25T00:00:00.000Z', '2026-12-25T23:59:59.999Z'],
  ['2026-12-25', 'America/Los_Angeles', '2026-12-25T08:00:00.000Z', '2026-12-26T07:59:59.999Z'],
  ['2026-03-29', 'Europe/London', '2026-03-29T00:00:00.000Z', '2026-03-29T22:59:59.999Z'], // a 23-hour day
  ['2026-10-25', 'Europe/London', '2026-10-24T23:00:00.000Z', '2026-10-25T23:59:59.999Z'], // a 25-hour day
  ['2026-11-01', 'America/Los_Angeles', '2026-11-01T07:00:00.000Z', '2026-11-02T07:59:59.999Z'],
  ['2026-12-31', 'Pacific/Kiritimati', '2026-12-30T10:00:00.000Z', '2026-12-31T09:59:59.999Z'],
  ['2011-12-30', 'Pacific/Apia', '2011-12-30T10:00:00.000Z', '2011-12-30T09:59:59.999Z'], // the day that did not exist: empty
]

/** Reply-by deadlines: [stored value, trip zone, date it means, the instant it ends (ISO)]. First rows are LEGACY (exactly midnight UTC), the rest are the new end-of-day shape. */
export const REPLY_BY: Array<[string, string, string, string]> = [
  ['2026-12-25T00:00:00.000Z', 'Asia/Hong_Kong', '2026-12-25', '2026-12-25T15:59:59.999Z'],
  ['2026-12-25T00:00:00.000Z', 'Europe/London', '2026-12-25', '2026-12-25T23:59:59.999Z'],
  ['2026-12-25T00:00:00.000Z', 'America/Los_Angeles', '2026-12-25', '2026-12-26T07:59:59.999Z'],
  ['2026-12-25T00:00:00+00:00', 'Pacific/Auckland', '2026-12-25', '2026-12-25T10:59:59.999Z'],
  ['2026-07-01T00:00:00.000Z', 'Europe/London', '2026-07-01', '2026-07-01T22:59:59.999Z'], // BST
  ['2026-12-25T15:59:59.999Z', 'Asia/Hong_Kong', '2026-12-25', '2026-12-25T15:59:59.999Z'],
  ['2026-12-25T23:59:59.999Z', 'Europe/London', '2026-12-25', '2026-12-25T23:59:59.999Z'],
  ['2026-12-26T07:59:59.999Z', 'America/Los_Angeles', '2026-12-25', '2026-12-26T07:59:59.999Z'],
  ['2026-12-25T10:59:59.999Z', 'Pacific/Auckland', '2026-12-25', '2026-12-25T10:59:59.999Z'],
]

/** [reply-by stored value, trip zone, instant checked, closed?] : the answer depends on the trip zone and the instant only, never on who is looking */
export const REPLY_BY_CLOSED: Array<[string, string, string, boolean]> = [
  ['2026-12-25T00:00:00.000Z', 'Asia/Hong_Kong', '2026-12-25T15:59:59.000Z', false],
  ['2026-12-25T00:00:00.000Z', 'Asia/Hong_Kong', '2026-12-25T16:00:00.000Z', true],
  ['2026-12-25T00:00:00.000Z', 'Europe/London', '2026-12-25T23:59:59.000Z', false],
  ['2026-12-25T00:00:00.000Z', 'Europe/London', '2026-12-26T00:00:00.000Z', true],
  ['2026-12-25T00:00:00.000Z', 'America/Los_Angeles', '2026-12-26T07:59:59.000Z', false],
  ['2026-12-25T00:00:00.000Z', 'America/Los_Angeles', '2026-12-26T08:00:00.000Z', true],
  ['2026-12-25T15:59:59.999Z', 'Asia/Hong_Kong', '2026-12-25T15:59:59.000Z', false],
  ['2026-12-25T15:59:59.999Z', 'Asia/Hong_Kong', '2026-12-25T16:00:00.000Z', true],
]

/** [calendar date, today, expected words] */
export const RELATIVE_DAY: Array<[string, string, string]> = [
  ['2026-12-21', '2026-12-21', 'Today'],
  ['2026-12-22', '2026-12-21', 'Tomorrow'],
  ['2026-12-20', '2026-12-21', 'Yesterday'],
  ['2026-12-26', '2026-12-21', 'In 5 days'],
  ['2026-12-18', '2026-12-21', '3 days ago'],
  ['2027-01-02', '2026-12-30', 'In 3 days'],
]

/** [start, end, expected] */
export const DATE_RANGE: Array<[string | null, string | null, string]> = [
  ['2026-01-05', '2026-01-07', '5–7 Jan 2026'],
  ['2026-02-28', '2026-03-02', '28 Feb – 2 Mar 2026'],
  ['2025-12-30', '2026-01-02', '30 Dec 2025 – 2 Jan 2026'],
  ['2026-01-05', '2026-01-05', '5 Jan 2026'],
  ['2026-09-05', '2026-09-08', '5–8 Sep 2026'], // never "Sept"
  ['2026-01-05', null, '5 Jan 2026'],
  [null, '2026-01-05', '5 Jan 2026'],
  [null, null, ''],
  ['junk', 'junk', ''],
]

/** [calendar date, formatDay, formatDateLong] */
export const DAY_TEXT: Array<[string, string, string]> = [
  ['2026-01-05', 'Mon 5 Jan', 'Monday 5 January 2026'],
  ['2026-12-21', 'Mon 21 Dec', 'Monday 21 December 2026'],
  ['2026-09-30', 'Wed 30 Sep', 'Wednesday 30 September 2026'],
  ['2028-02-29', 'Tue 29 Feb', 'Tuesday 29 February 2028'],
]

/** [instant, trip zone, viewer zone, now, expected formatDeadline]: the reader's own time first, the trip's in brackets (review 141 section 4.6) */
export const DEADLINE_TEXT: Array<[string, string, string, string, string]> = [
  ['2027-01-09T21:30:00Z', 'Asia/Tokyo', 'Europe/London', '2027-01-02T12:00:00Z', 'Sat 9 Jan, 21:30 your time (Sun 10 Jan, 06:30 in Tokyo)'],
  ['2027-01-09T21:30:00Z', 'Asia/Tokyo', 'Asia/Tokyo', '2027-01-02T12:00:00Z', 'Sun 10 Jan, 06:30'],
  ['2026-11-20T10:00:00Z', 'Asia/Tokyo', 'Europe/London', '2026-11-16T12:00:00Z', 'Fri 20 Nov, 10:00 your time (19:00 in Tokyo)'],
  ['2026-12-12T09:00:00Z', 'Asia/Hong_Kong', 'Europe/London', '2026-11-16T12:00:00Z', 'Sat 12 Dec, 09:00 your time (17:00 in Hong Kong)'],
  ['2026-12-12T09:00:00Z', 'Asia/Hong_Kong', 'Asia/Hong_Kong', '2026-11-16T12:00:00Z', 'Sat 12 Dec, 17:00'],
  ['2026-12-12T09:00:00Z', 'Asia/Hong_Kong', 'Asia/Shanghai', '2026-11-16T12:00:00Z', 'Sat 12 Dec, 17:00'], // same clock, different name
  ['2026-12-12T17:00:00Z', 'Europe/London', 'Asia/Tokyo', '2026-11-16T12:00:00Z', 'Sun 13 Dec, 02:00 your time (Sat 12 Dec, 17:00 in the UK)'],
  ['2026-07-12T16:00:00Z', 'Europe/London', 'Europe/London', '2026-06-01T12:00:00Z', 'Sun 12 Jul, 17:00'],
  ['2027-01-08T03:00:00Z', 'Asia/Tokyo', 'Europe/London', '2026-12-21T12:00:00Z', 'Fri 8 Jan 2027, 03:00 your time (12:00 in Tokyo)'],
  ['2026-12-31T23:30:00Z', 'Pacific/Auckland', 'Pacific/Auckland', '2026-12-21T12:00:00Z', 'Fri 1 Jan 2027, 12:30'],
]

/** [zone, zonePlace]: what goes after "in" */
export const ZONE_PLACE: Array<[string, string]> = [
  ['Asia/Tokyo', 'Tokyo'], ['Europe/London', 'the UK'], ['Asia/Hong_Kong', 'Hong Kong'], ['America/New_York', 'New York'],
  ['Asia/Kolkata', 'India'], ['America/Argentina/Buenos_Aires', 'Buenos Aires'], ['UTC', 'UTC'],
]

/** [stored plan time, plan date, trip zone, viewer zone, expected formatPlanTime] */
export const PLAN_TIME_TEXT: Array<[string, string, string, string, string]> = [
  ['09:00:00', '2026-12-21', 'Asia/Tokyo', 'Europe/London', '09:00 Tokyo time'],
  ['09:00:00', '2026-12-21', 'Asia/Tokyo', 'Asia/Tokyo', '09:00'],
  ['09:00', '2026-12-21', 'Europe/London', 'Europe/London', '09:00'],
  ['09:00', '2026-12-21', 'Europe/London', 'America/Los_Angeles', '09:00 UK time'],
  ['09:00', '2026-03-29', 'Europe/London', 'Europe/Dublin', '09:00'], // the clocks moved together that day
  ['09:00', '2026-03-29', 'Europe/London', 'Europe/Paris', '09:00 UK time'],
  ['', '2026-12-21', 'Asia/Tokyo', 'Europe/London', ''],
]

/** [instant, now, expected formatRelative] */
export const RELATIVE_INSTANT: Array<[string, string, string]> = [
  ['2026-12-21T12:00:20Z', '2026-12-21T12:00:00Z', 'Just now'],
  ['2026-12-21T12:05:00Z', '2026-12-21T12:00:00Z', 'In 5 minutes'],
  ['2026-12-21T11:59:00Z', '2026-12-21T12:00:00Z', '1 minute ago'],
  ['2026-12-21T15:00:00Z', '2026-12-21T12:00:00Z', 'In 3 hours'],
  ['2026-12-21T09:00:00Z', '2026-12-21T12:00:00Z', '3 hours ago'],
  ['2026-12-24T12:00:00Z', '2026-12-21T12:00:00Z', 'In 3 days'],
  ['2026-12-19T12:00:00Z', '2026-12-21T12:00:00Z', '2 days ago'],
]
