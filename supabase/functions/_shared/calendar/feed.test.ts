import { assert, assertEquals } from 'jsr:@std/assert@1'
import { buildFeed, type FeedData } from './feed.ts'
import { escapeText, foldLine } from './ics.ts'
import { ME, TRIP, tokyo } from './testdata/fixture.ts'
import { byUid, events, instant, prop, readIcs } from './testdata/readIcs.ts'

const APP = 'https://trips.fontem.ai'
const feed = (d: FeedData = tokyo()) => buildFeed(d, APP)
const clock = (at: number, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
const value = (ics: string, uid: string, name: string) => prop(byUid(readIcs(ics), uid), name)?.value

Deno.test('golden file: the Tokyo trip feed is exactly as recorded', () => {
  // after an intended change, record it again and read the diff:
  //   npx -y deno eval --no-lock "import {buildFeed} from './supabase/functions/_shared/calendar/feed.ts'; import {tokyo} from './supabase/functions/_shared/calendar/testdata/fixture.ts'; Deno.writeTextFileSync('supabase/functions/_shared/calendar/testdata/tokyo.ics', buildFeed(tokyo(), 'https://trips.fontem.ai'))"
  assertEquals(feed(), Deno.readTextFileSync(new URL('./testdata/tokyo.ics', import.meta.url)))
})

Deno.test('strict round trip: the file is well formed and the text comes back as typed', () => {
  const cal = readIcs(feed())
  const long = byUid(cal, 'event-20000000-0000-4000-8000-000000000007')
  assert(prop(long, 'SUMMARY')!.value.replace(/\\,/g, ',').endsWith('far past seventy-five octets, with é and 温泉 in it'))
  assertEquals(prop(cal, 'X-WR-CALNAME')!.value, 'Tokyo\\, spring\\; 東京')
  assertEquals(prop(byUid(cal, 'event-20000000-0000-4000-8000-000000000002'), 'LOCATION')!.value, 'Shinjuku\\, Tokyo\\nsecond floor\\; ask for Jo [email]')
})

Deno.test('times seen from London and Hong Kong, across the British clock change, using the file\'s own VTIMEZONE', () => {
  const cal = readIcs(feed())
  const see = (uid: string, name = 'DTSTART') => {
    const at = instant(cal, prop(byUid(cal, uid), name)!)
    return [clock(at, 'Asia/Tokyo'), clock(at, 'Europe/London'), clock(at, 'Asia/Hong_Kong')]
  }
  assertEquals(see('travel-20000000-0000-4000-8000-000000000001-'), ['26/03, 15:30', '26/03, 06:30', '26/03, 14:30'])
  // crosses midnight: ends on the next day
  assertEquals(see('event-20000000-0000-4000-8000-000000000002'), ['27/03, 22:00', '27/03, 13:00', '27/03, 21:00'])
  assertEquals(see('event-20000000-0000-4000-8000-000000000002', 'DTEND'), ['28/03, 01:30', '27/03, 16:30', '28/03, 00:30'])
  // after London has moved to summer time: the difference is 8 hours, not 9
  assertEquals(see('event-20000000-0000-4000-8000-000000000003'), ['28/03, 11:00', '28/03, 03:00', '28/03, 10:00'])
})

Deno.test('a flight that lands the next day: setting off is a floating time on the day it happens; getting home likewise', () => {
  const cal = readIcs(feed())
  const setoff = prop(byUid(cal, `travel-20000000-0000-4000-8000-000000000001-${ME}-setoff@`), 'DTSTART')!
  assertEquals([setoff.value, setoff.params.TZID], ['20270325T092500', undefined])
  assertEquals(prop(byUid(cal, `travel-20000000-0000-4000-8000-000000000006-${ME}-home@`), 'DTSTART')!.value, '20270331T051000')
  assertEquals(value(feed(), `travel-20000000-0000-4000-8000-000000000001-${ME}@`, 'SUMMARY'), 'Sam arrives (BA 5)')
})

Deno.test('days, stays, cancellations, deadlines', () => {
  const cal = readIcs(feed())
  const days = (uid: string) => [prop(byUid(cal, uid), 'DTSTART')!.value, prop(byUid(cal, uid), 'DTEND')!.value]
  assertEquals(days('trip-'), ['20270326', '20270331'])
  assertEquals(days('event-20000000-0000-4000-8000-000000000004'), ['20270325', '20270326'])   // before the trip
  assertEquals(days('event-20000000-0000-4000-8000-000000000005'), ['20270331', '20270401'])   // after it
  assertEquals(days('booking-30000000-0000-4000-8000-000000000001'), ['20270326', '20270331'])   // the stay, check-out day included
  assertEquals(prop(byUid(cal, 'booking-30000000-0000-4000-8000-000000000002'), 'STATUS')!.value, 'CANCELLED')
  assert(!byUid(cal, 'booking-30000000-0000-4000-8000-000000000003'), 'a booking already shown as its plan entry is not listed twice')
  assertEquals(days('question-'), ['20270320', '20270321'])   // 08:00 UTC is 17:00 on the 20th in Tokyo
  assertEquals(days('rsvp-'), ['20270301', '20270302'])
  assertEquals(days('todo-50000000-0000-4000-8000-000000000002'), ['20270326', '20270327'])
  assertEquals(prop(byUid(cal, 'event-20000000-0000-4000-8000-000000000007'), 'DTEND'), undefined)
  assertEquals(prop(byUid(cal, 'question-'), 'URL')!.value, `${APP}/${TRIP}?open=question:40000000-0000-4000-8000-000000000001`)
})

Deno.test('a change raises SEQUENCE and LAST-MODIFIED and keeps the UID; nothing changed means byte-identical', () => {
  assertEquals(feed(), feed())
  const uid = 'event-20000000-0000-4000-8000-000000000003'
  const d = tokyo()
  d.trips[0].events[2].updated_at = '2027-01-06T10:00:00.000001+00:00'
  assertEquals(value(feed(d), uid, 'UID'), value(feed(), uid, 'UID'))
  assert(Number(value(feed(d), uid, 'SEQUENCE')) > Number(value(feed(), uid, 'SEQUENCE')))
  assertEquals(value(feed(d), uid, 'LAST-MODIFIED'), '20270106T100000Z')
})

Deno.test('nothing private: no amounts, notes or email addresses, even when the rows carry them', () => {
  const d = tokyo() as unknown as { trips: Array<Record<string, unknown> & { events: Array<Record<string, unknown>>; bookings: Array<Record<string, unknown>> }> }
  d.trips[0].events[2].metadata = { cost: 'SECRET-COST 4200' }
  d.trips[0].events[2].description = 'SECRET-DESCRIPTION'
  d.trips[0].bookings[0].amount = 987654
  d.trips[0].bookings[0].confirmation_ref = 'SECRET-REF'
  const out = feed(d as unknown as FeedData)
  for (const banned of ['PRIVATE-NOTE', '£', 'paid', 'SECRET', '4200', '987654', '@example', 'jo@']) assert(!out.includes(banned), banned)
})

Deno.test('London trip over the spring clock change: the VTIMEZONE carries the change', () => {
  const d = tokyo()
  d.trips[0].time_zone = 'Europe/London'
  d.trips[0].events = [
    { ...d.trips[0].events[2], id: 'a', event_date: '2027-03-27', start_time: '10:00:00', end_time: null },
    { ...d.trips[0].events[2], id: 'b', event_date: '2027-03-28', start_time: '10:00:00', end_time: null },
    { ...d.trips[0].events[2], id: 'c', event_date: '2027-10-31', start_time: '10:00:00', end_time: null },
  ]
  d.trips[0].bookings = []
  const cal = readIcs(feed(d))
  const utc = (id: string) => new Date(instant(cal, prop(byUid(cal, `event-${id}@`), 'DTSTART')!)).toISOString().slice(11, 16)
  assertEquals([utc('a'), utc('b'), utc('c')], ['10:00', '09:00', '10:00'])
  assert(feed(d).includes('BEGIN:DAYLIGHT\r\nDTSTART:20270328T010000\r\nTZOFFSETFROM:+0000\r\nTZOFFSETTO:+0100'))
})

Deno.test('folding never splits a character; escaping covers backslash, comma, semicolon and every newline', () => {
  const folded = foldLine('SUMMARY:' + '温'.repeat(60))
  for (const l of folded.split('\r\n')) assert(new TextEncoder().encode(l).length <= 75)
  assertEquals(folded.replace(/\r\n /g, ''), 'SUMMARY:' + '温'.repeat(60))
  assertEquals(escapeText('a\\b;c,d\r\ne\nf\u0007'), 'a\\\\b\\;c\\,d\\ne\\nf')
})

Deno.test('an empty "all my trips" feed is still a valid calendar', () => {
  const cal = readIcs(feed({ user_id: ME, scope: 'all', trips: [] }))
  assertEquals(events(cal).length, 0)
  assertEquals(prop(cal, 'X-WR-CALNAME')!.value, 'My trips')
})
