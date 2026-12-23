/**
 * What a traveller needs on the trip, worked out from what is already loaded: every live booking with its day, address and file; the stay of tonight;
 * tomorrow's first thing; who arrives today. Pure: "today" is an argument (the trip's own day, `tripToday`), so it is the same on a phone in any zone.
 */
import { addDays } from '../../../lib/time/ymd'
import { formatDay, formatTime } from '../../../lib/time/format'
import { bookingFileOf, type BookingFile } from '../../../lib/queries/useBookingFile'
import { bookingLooksLikeAccommodation, isLiveBooking, readDerivedKey } from '../../plan/lib/planList'
import { isTravelDetailsEvent, travelEventDirection } from '../../people/lib/travelDetails'
import type { Booking } from '../../../lib/queries/useBookings'
import type { Tables } from '../../../types/database.types'
import type { TimelineEvent } from '../../../types'
import type { PlanItem } from '../../plan/lib/planItems'

export type Place = Tables<'places'>

export interface SectionLike {
  section_type?: string | null
  options: ReadonlyArray<{ id: string; title?: string; place_id?: string | null; metadata?: unknown }>
}

export interface BookingView {
  id: string
  title: string
  reference: string | null
  /** The booking's own day, else the day of the plan entry or option it belongs to. Null: no day yet. */
  date: string | null
  endDate: string | null
  time: string | null
  place: Place | null
  eventId: string | null
  optionId: string | null
  isStay: boolean
  /** Who the plan entry is for; null when nothing says. */
  participantIds: string[] | null | undefined
  file: BookingFile | null
  link: string | null
}

export interface BookingViewsInput {
  bookings: ReadonlyArray<Booking>
  events: ReadonlyArray<TimelineEvent>
  places: ReadonlyArray<Place>
  sections: ReadonlyArray<SectionLike>
}

/** The plan entry a booking belongs to: linked to it, to its option, or made from it with "Make it an event". */
export function eventOfBooking(booking: Pick<Booking, 'id' | 'timeline_event_id' | 'option_id'>, events: ReadonlyArray<TimelineEvent>): TimelineEvent | undefined {
  return (
    events.find((e) => e.id === booking.timeline_event_id) ??
    (booking.option_id ? events.find((e) => e.source_option_id === booking.option_id) : undefined) ??
    events.find((e) => {
      const key = readDerivedKey(e.metadata)
      return key === `accommodation_span:${booking.id}` || key === `flight_day:${booking.id}`
    })
  )
}

const proposedDate = (metadata: unknown): string | null => {
  const v = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).proposed_date : null
  return typeof v === 'string' ? v : null
}

const WEB = /^https?:\/\//i

/** Every booking that is not cancelled, by day (no day last). */
export function bookingViews({ bookings, events, places, sections }: BookingViewsInput): BookingView[] {
  const placeById = new Map(places.map((p) => [p.id, p]))
  return bookings
    .filter(isLiveBooking)
    .map((b): BookingView => {
      const event = eventOfBooking(b, events)
      const section = sections.find((s) => s.options.some((o) => o.id === b.option_id))
      const option = section?.options.find((o) => o.id === b.option_id)
      const extra = b as Booking & { end_date?: string | null; place_id?: string | null }
      const date = b.booking_date ?? event?.event_date ?? proposedDate(option?.metadata)
      const placeId = extra.place_id ?? event?.place_id ?? option?.place_id
      const url = b.document_url?.trim()
      return {
        id: b.id,
        title: b.title,
        reference: b.confirmation_ref?.trim() || null,
        date,
        endDate: extra.end_date && date && extra.end_date > date ? extra.end_date : null,
        time: event && !event.all_day && event.event_date === date ? event.start_time : null,
        place: (placeId ? placeById.get(placeId) : null) ?? null,
        eventId: event?.id ?? null,
        optionId: b.option_id,
        isStay: section?.section_type === 'accommodation' || event?.category === 'accommodation' || bookingLooksLikeAccommodation(b),
        participantIds: event ? event.participant_ids : undefined,
        file: bookingFileOf(b),
        link: url && WEB.test(url) ? url : null,
      }
    })
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title))
}

export interface Stay {
  name: string
  address: string | null
  place: Place | null
  /** Words for where it is, when there is no saved place. */
  where: string | null
  start: string
  end: string | null
  booking: BookingView | null
  eventId: string | null
}

export interface StayInput {
  trip: { start_date: string; end_date: string }
  views: ReadonlyArray<BookingView>
  events: ReadonlyArray<TimelineEvent>
  places: ReadonlyArray<Place>
  today: string
  userId: string | null
}

const CHECK_OUT = /\bcheck(ing)?[ -]?out\b/i
const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !['check', 'hotel', 'booking', 'stay'].includes(w)))

/** Every stay, from accommodation bookings and accommodation plan entries. A stay with no check-out lasts until the next one, or the trip's end. */
export function stays({ trip, views, events, places, userId }: Omit<StayInput, 'today'>): Stay[] {
  const placeById = new Map(places.map((p) => [p.id, p]))
  const out: Stay[] = []
  for (const v of views) {
    if (!v.isStay) continue
    out.push({ name: v.place?.name ?? v.title, address: v.place?.address?.trim() || null, place: v.place, where: null, start: v.date ?? trip.start_date, end: v.endDate, booking: v, eventId: v.eventId })
  }
  const taken = new Set(views.map((v) => v.eventId))
  for (const e of events) {
    if (e.category !== 'accommodation' || taken.has(e.id) || !e.event_date || CHECK_OUT.test(e.title)) continue
    // Somebody else's own room is not where "we" are staying.
    if (e.participant_ids && (!userId || !e.participant_ids.includes(userId))) continue
    const place = (e.place_id ? placeById.get(e.place_id) : null) ?? null
    out.push({ name: place?.name ?? e.location?.trim() ?? e.title, address: place?.address?.trim() || null, place, where: e.location?.trim() || null, start: e.event_date, end: null, booking: null, eventId: e.id })
  }
  // A plan entry and a booking for the same night and the same name are one stay: the booking speaks, the entry lends the address.
  const merged: Stay[] = []
  for (const s of out) {
    const twin = !s.booking ? merged.find((m) => m.booking && m.start === s.start && [...words(s.name)].some((w) => words(`${m.name} ${m.booking!.title}`).has(w))) : undefined
    if (!twin) merged.push(s)
    else if (!twin.address && s.address) Object.assign(twin, { address: s.address, place: s.place, name: s.name })
  }
  merged.sort((a, b) => a.start.localeCompare(b.start) || Number(!!b.booking) - Number(!!a.booking))
  return merged.map((s) => {
    if (s.end) return s
    const next = merged.find((o) => o.start > s.start)?.start
    const fallback = s.start < trip.end_date ? trip.end_date : addDays(s.start, 1)
    return { ...s, end: next ?? fallback }
  })
}

/** The stay covering tonight, else the next one; on the last morning, the one being left. */
export function stayForNight(input: StayInput): Stay | null {
  const all = stays(input)
  const { today } = input
  const covering = all.filter((s) => s.start <= today && today < s.end!)
  if (covering.length) return covering.find((s) => s.start === covering[covering.length - 1].start)!
  return all.find((s) => s.start > today) ?? all.find((s) => s.end === today) ?? null
}

/** Bookings with a reference whose first or last day is today or tomorrow. */
export function bookingsSoon(views: ReadonlyArray<BookingView>, today: string): BookingView[] {
  const days = [today, addDays(today, 1)]
  return views.filter((v) => v.reference && (days.includes(v.date ?? '') || days.includes(v.endDate ?? '')))
}

/** The first day "Good to have" shows: a week before the start, or the day before the person's own arrival when that is earlier. */
export function essentialsFrom(startDate: string, ownArrival: string | null = null): string {
  const weekBefore = addDays(startDate.slice(0, 10), -7)
  const dayBefore = ownArrival ? addDays(ownArrival.slice(0, 10), -1) : null
  return dayBefore && dayBefore < weekBefore ? dayBefore : weekBefore
}

/** To the end of the last day. `today` is the trip's own day (`tripToday`). */
export function showsEssentials(trip: { start_date: string; end_date: string }, today: string, ownArrival: string | null = null): boolean {
  return today >= essentialsFrom(trip.start_date, ownArrival) && today <= trip.end_date.slice(0, 10)
}

export interface TomorrowLine {
  text: string
  note: string | null
}

const firstLine = (text: string | null | undefined) => text?.split('\n').map((l) => l.trim()).find(Boolean) ?? null

/**
 * "Tomorrow: 09:00 Avalanche safety course, and 1 more": the plan of the viewer's tomorrow. `items` are what Days shows (decided or booked);
 * `loose` are bookings on no plan entry. Other people's own entries and journeys are not the viewer's tomorrow.
 */
export function tomorrowLine(input: {
  items: ReadonlyArray<PlanItem>
  events: ReadonlyArray<TimelineEvent>
  loose: ReadonlyArray<{ date: string | null; title: string; isStay: boolean }>
  today: string
  userId: string | null
  /** The day the trip (or the person's own earlier journey) starts: nothing is said about "tomorrow" before the day before it. */
  firstDay?: string
}): TomorrowLine | null {
  if (input.firstDay && input.today < addDays(input.firstDay, -1)) return null
  const date = addDays(input.today, 1)
  const events = new Map(input.events.map((e) => [e.id, e]))
  const mine = input.items.filter((i) => {
    if (i.date !== date || (i.stage !== 'decided' && i.stage !== 'booked')) return false
    const who = i.eventId ? events.get(i.eventId)?.participant_ids : null
    return !who || (!!input.userId && who.includes(input.userId))
  })
  const things = [
    ...mine.map((i) => ({ time: i.allDay ? null : i.startTime, title: i.title, note: firstLine(i.description) })),
    ...input.loose.filter((b) => b.date === date && !b.isStay).map((b) => ({ time: null, title: b.title, note: null })),
  ].sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'))
  const first = things[0]
  if (!first) return null
  const more = things.length > 1 ? `, and ${things.length - 1} more` : ''
  return { text: `Tomorrow: ${first.time ? `${formatTime(first.time)} ` : ''}${first.title}${more}`, note: first.note }
}

/** "Arriving today: Jun, 14:20 · Sam, 16:00", from people's own travel. */
export function arrivalsLine(input: {
  events: ReadonlyArray<TimelineEvent>
  people: ReadonlyArray<{ user_id: string; active?: boolean | null; confirmation_status?: string | null; user?: { full_name?: string | null; first_name?: string | null } | null }>
  today: string
  userId: string | null
}): string | null {
  const byId = new Map(input.people.map((p) => [p.user_id, p]))
  const arriving = input.events
    .filter((e) => e.event_date === input.today && isTravelDetailsEvent(e) && travelEventDirection(e) === 'arrival')
    .flatMap((e) =>
      (e.participant_ids ?? []).flatMap((id) => {
        const p = byId.get(id)
        if (!p || p.active === false || p.confirmation_status === 'declined' || p.confirmation_status === 'cancelled') return []
        const name = id === input.userId ? 'you' : p.user?.first_name || p.user?.full_name?.split(' ')[0] || 'someone'
        return [{ time: e.all_day ? null : e.start_time, name }]
      })
    )
    .sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'))
  if (!arriving.length) return null
  const shown = arriving.slice(0, 3).map((a) => (a.time ? `${a.name}, ${formatTime(a.time)}` : a.name))
  return `Arriving today: ${shown.join(' · ')}${arriving.length > 3 ? ` and ${arriving.length - 3} more` : ''}`
}

/** "Sun 24 Jan to Sun 31 Jan", "Mon 25 Jan, 09:00". */
export function bookingWhen(v: Pick<BookingView, 'date' | 'endDate' | 'time'>): string | null {
  if (!v.date) return null
  return `${formatDay(v.date)}${v.time ? `, ${formatTime(v.time)}` : ''}${v.endDate ? ` to ${formatDay(v.endDate)}` : ''}`
}
