// The calendar feed: what one person's subscribed calendar shows. Pure: the rows come from the database function calendar_feed() (which already limits them to what that
// person can see and selects no costs), and this turns them into iCalendar text. The same rules as the Plan screen and the assistant's get_plan: ../plan/planList.ts.
// Deliberately NOT in the output: costs, notes, descriptions, confirmation references, email addresses, anyone else's travel.
import { bookingLooksLikeAccommodation, bookingStayEnd, isLiveBooking, isOutTravel } from '../plan/planList.ts'
import { escapeText, foldLine, icsDate, icsLocal, icsUtc, vtimezone } from './ics.ts'
import { isExtraTravelLeg, isTravelDetailsEvent, travelEventAirportCode, travelEventDirection, travelEventFlightRef, travelLegOtherEnd } from '../todos/deps/travelDetails.ts'
import type { Json } from '../todos/deps/json.ts'
import { addDays, parseYmd } from '../time/ymd.ts'
import { parseTime } from '../time/zones.ts'
import { replyByDate } from '../time/replyBy.ts'
import { tripZone } from '../time/tripToday.ts'

export interface FeedEvent {
  id: string
  title: string
  event_date: string
  start_time: string | null
  end_time: string | null
  all_day: boolean | null
  category: string
  location: string | null
  place_name: string | null
  place_address: string | null
  updated_at: string | null
  metadata: Json | null
  /** Only used to apply the plan's "a travel row of one person who is out is left off" rule; never printed. */
  participant_ids?: string[] | null
}
export interface FeedBooking {
  id: string
  title: string
  vendor: string | null
  notes: string | null
  booking_date: string | null
  end_date: string | null
  status: string
  timeline_event_id: string | null
  place_name: string | null
  place_address: string | null
  updated_at: string | null
}
export interface FeedTrip {
  id: string
  name: string
  location: string | null
  start_date: string
  end_date: string
  time_zone: string | null
  updated_at: string | null
  confirmation_enabled: boolean | null
  confirmation_deadline: string | null
  my_status: string
  events: FeedEvent[]
  bookings: FeedBooking[]
  questions: Array<{ id: string; title: string; vote_deadline: string; updated_at: string | null }>
  todos: Array<{ id: string; title: string; due_date: string | null; deadline_kind: string; updated_at: string | null }>
}
export interface FeedData {
  user_id: string
  scope: 'trip' | 'all'
  trips: FeedTrip[]
}

const UID_HOST = 'trips.fontem.ai'
const EPOCH = Date.UTC(2024, 0, 1)

/** Titles and places are typed by people: an email address in one must not travel to a calendar. */
const scrub = (s: string): string => s.replace(/[^\s<>()@,;:]+@[^\s<>()@,;:]+\.[a-z]{2,}/gi, '[email]')

interface Item {
  uid: string
  /** the newest change of anything this item shows */
  changed: number
  summary: string
  url: string
  location?: string
  cancelled?: boolean
  when:
    | { kind: 'days'; start: string; endExclusive: string }
    | { kind: 'zoned'; tz: string; start: [string, string]; end: [string, string] | null }
    | { kind: 'floating'; start: [string, string] }
}

const stamp = (...values: Array<string | null | undefined>): number => {
  let max = EPOCH
  for (const v of values) {
    const t = v ? Date.parse(v) : NaN
    if (Number.isFinite(t) && t > max) max = t
  }
  return max
}

const oneDay = (date: string): Item['when'] => ({ kind: 'days', start: date, endExclusive: addDays(date, 1) })
const validDate = (d: string | null | undefined): d is string => !!d && !!parseYmd(d)

function placeText(row: { location?: string | null; place_name: string | null; place_address: string | null }, extra?: string | null): string | undefined {
  const parts = [row.location || row.place_name, row.location ? null : row.place_address, extra].filter((p): p is string => !!p && !!p.trim())
  return parts.length ? parts.join(', ') : undefined
}

/** A timed or all-day plan entry, on the trip's clock. An end before the start is the next day. */
function eventWhen(e: FeedEvent, tz: string): Item['when'] {
  const start = e.all_day ? null : parseTime(e.start_time)
  if (!start) return oneDay(e.event_date)
  const startT = e.start_time!.slice(0, 5)
  const endT = parseTime(e.end_time) ? e.end_time!.slice(0, 5) : null
  const end: [string, string] | null = !endT || endT === startT ? null : [endT < startT ? addDays(e.event_date, 1) : e.event_date, endT]
  return { kind: 'zoned', tz, start: [e.event_date, startT], end }
}

function travelItems(e: FeedEvent, trip: FeedTrip, userId: string, tz: string, url: string, changed: number): Item[] {
  const direction = travelEventDirection(e)
  const ref = travelEventFlightRef(e)
  const airport = travelEventAirportCode(e)
  const title = scrub(e.title)
  const summary = ref && !title.replace(/\s+/g, '').toUpperCase().includes(ref.replace(/\s+/g, '').toUpperCase()) ? `${title} (${scrub(ref)})` : title
  const base = `travel-${e.id}-${userId}`
  const items: Item[] = [{ uid: `${base}@${UID_HOST}`, changed, summary, url, location: placeText(e, airport), when: eventWhen(e, tz) }]
  if (isExtraTravelLeg(e)) return items
  // The other end of the journey (setting off, getting home) is on the clock of a place the app does not know, so it is written as a "floating" time:
  // the same clock reading wherever the calendar is, which is what the person typed.
  const other = travelLegOtherEnd(e)
  const extra = (suffix: string, label: string, date: string | null, time: string | null) => {
    if (!validDate(date)) return
    items.push({
      uid: `${base}-${suffix}@${UID_HOST}`, changed, url, summary: `${label}: ${trip.name}${ref ? ` (${scrub(ref)})` : ''}`,
      when: time && parseTime(time) ? { kind: 'floating', start: [date, time] } : oneDay(date),
    })
  }
  if (direction === 'arrival') extra('setoff', 'Set off', other.setOffDate, other.setOffTime)
  if (direction === 'departure') extra('home', 'Get home', other.homeDate, other.homeTime)
  return items
}

function tripItems(trip: FeedTrip, userId: string, appBaseUrl: string): Item[] {
  const tz = tripZone(trip)
  const home = `${appBaseUrl}/${trip.id}`
  const items: Item[] = []
  const tripChanged = stamp(trip.updated_at)

  items.push({
    uid: `trip-${trip.id}@${UID_HOST}`, changed: tripChanged, summary: scrub(trip.name), url: home,
    location: trip.location ? scrub(trip.location) : undefined,
    when: { kind: 'days', start: trip.start_date, endExclusive: addDays(trip.end_date < trip.start_date ? trip.start_date : trip.end_date, 1) },
  })

  // the Plan screen's own rule: the travel of somebody who is not coming is not on the plan (the feed only ever holds the reader's own travel)
  const out = new Set(['declined', 'cancelled'].includes(trip.my_status) ? [userId] : [])
  const eventDates = new Map<string, string>()
  for (const e of trip.events) {
    if (!validDate(e.event_date) || isOutTravel({ metadata: e.metadata, participant_ids: e.participant_ids ?? null } as Parameters<typeof isOutTravel>[0], out)) continue
    eventDates.set(e.id, e.event_date)
    // the booking linked to this entry also changes it (the Plan screen shows them as one)
    const linked = trip.bookings.filter((b) => b.timeline_event_id === e.id).map((b) => b.updated_at)
    const changed = stamp(e.updated_at, trip.updated_at, ...linked)
    const url = `${home}?open=item:${e.id}`
    if (isTravelDetailsEvent(e)) items.push(...travelItems(e, trip, userId, tz, url, changed))
    else items.push({ uid: `event-${e.id}@${UID_HOST}`, changed, summary: scrub(e.title), url, location: placeText(e), when: eventWhen(e, tz) })
  }

  for (const b of trip.bookings) {
    if (!validDate(b.booking_date)) continue
    const cancelled = !isLiveBooking(b)
    const stayEnd = b.end_date && b.end_date > b.booking_date ? b.end_date : bookingLooksLikeAccommodation(b) ? bookingStayEnd(b) : null
    // already in the feed as its plan entry on that day (stays and cancellations are still listed)
    if (!cancelled && !stayEnd && b.timeline_event_id && eventDates.get(b.timeline_event_id) === b.booking_date) continue
    items.push({
      uid: `booking-${b.id}@${UID_HOST}`, changed: stamp(b.updated_at, trip.updated_at), cancelled,
      summary: scrub(cancelled ? `Cancelled: ${b.title}` : b.title), url: `${home}/plan`, location: placeText(b),
      // a stay covers its check-out day, as the banner on the Plan screen does
      when: { kind: 'days', start: b.booking_date, endExclusive: addDays(stayEnd ?? b.booking_date, 1) },
    })
  }

  for (const q of trip.questions) {
    const date = replyByDate(q.vote_deadline, tz)
    if (!date) continue
    items.push({ uid: `question-${q.id}@${UID_HOST}`, changed: stamp(q.updated_at, trip.updated_at), summary: scrub(`Answer by today: ${q.title}`), url: `${home}?open=question:${q.id}`, when: oneDay(date) })
  }

  if (trip.confirmation_enabled && trip.confirmation_deadline && ['pending', 'interested', 'conditional'].includes(trip.my_status)) {
    const date = replyByDate(trip.confirmation_deadline, tz)
    if (date) items.push({ uid: `rsvp-${trip.id}-${userId}@${UID_HOST}`, changed: tripChanged, summary: scrub(`Reply by today: ${trip.name}`), url: `${home}?open=rsvp`, when: oneDay(date) })
  }

  for (const t of trip.todos) {
    const date = t.deadline_kind === 'before_trip' ? trip.start_date : t.due_date
    if (!validDate(date)) continue
    items.push({ uid: `todo-${t.id}@${UID_HOST}`, changed: stamp(t.updated_at, trip.updated_at), summary: scrub(`To-do due: ${t.title}`), url: `${home}?open=todo:${t.id}`, when: oneDay(date) })
  }

  return items
}

function eventLines(item: Item): string[] {
  const modified = icsUtc(item.changed)
  const lines = [
    'BEGIN:VEVENT',
    `UID:${item.uid}`,
    // no METHOD, so DTSTAMP is "when this information was last revised" (RFC 5545 3.8.7.2); using the change time also keeps the file byte-identical between reads
    `DTSTAMP:${modified}`,
    `LAST-MODIFIED:${modified}`,
    `SEQUENCE:${Math.floor((item.changed - EPOCH) / 1000)}`,
  ]
  const w = item.when
  if (w.kind === 'days') lines.push(`DTSTART;VALUE=DATE:${icsDate(w.start)}`, `DTEND;VALUE=DATE:${icsDate(w.endExclusive)}`, 'TRANSP:TRANSPARENT')
  else if (w.kind === 'floating') lines.push(`DTSTART:${icsLocal(...w.start)}`)
  else {
    lines.push(`DTSTART;TZID=${w.tz}:${icsLocal(...w.start)}`)
    if (w.end) lines.push(`DTEND;TZID=${w.tz}:${icsLocal(...w.end)}`)
  }
  lines.push(`SUMMARY:${escapeText(item.summary)}`)
  if (item.location) lines.push(`LOCATION:${escapeText(scrub(item.location))}`)
  lines.push(`DESCRIPTION:${escapeText(`Open in Trips: ${item.url}`)}`, `URL:${item.url}`, `STATUS:${item.cancelled ? 'CANCELLED' : 'CONFIRMED'}`, 'END:VEVENT')
  return lines
}

export function buildFeed(data: FeedData, appBaseUrl: string): string {
  const base = appBaseUrl.replace(/\/+$/, '')
  const items = data.trips.flatMap((t) => tripItems(t, data.user_id, base))
  const name = data.scope === 'trip' && data.trips[0] ? scrub(data.trips[0].name) : 'My trips'

  const years = new Map<string, [number, number]>()
  for (const i of items) {
    if (i.when.kind !== 'zoned') continue
    for (const [date] of [i.when.start, i.when.end ?? i.when.start]) {
      const y = parseYmd(date)!.y
      const range = years.get(i.when.tz) ?? [y, y]
      years.set(i.when.tz, [Math.min(range[0], y), Math.max(range[1], y)])
    }
  }

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//trips.fontem.ai//Trips calendar//EN',
    'CALSCALE:GREGORIAN',
    `NAME:${escapeText(name)}`,
    `X-WR-CALNAME:${escapeText(name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ]
  for (const [tz, [from, to]] of [...years].sort(([a], [b]) => a.localeCompare(b))) lines.push(...vtimezone(tz, from, to))
  for (const item of items) lines.push(...eventLines(item))
  lines.push('END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}
