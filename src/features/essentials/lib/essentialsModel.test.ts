import { describe, expect, it } from 'vitest'
import { arrivalsLine, bookingViews, bookingsSoon, essentialsFrom, showsEssentials, stayForNight, tomorrowLine, type StayInput } from './essentialsModel'
import { tripToday } from '../../../lib/time'
import type { Booking } from '../../../lib/queries/useBookings'
import type { PlanItem } from '../../plan/lib/planItems'
import type { TimelineEvent } from '../../../types'

const trip = { start_date: '2027-01-24', end_date: '2027-01-31' }
const place = (id: string, name: string, address: string | null = `${name} street 1`) => ({ id, name, address }) as never
const booking = (over: Partial<Booking> & Record<string, unknown>) => ({ id: 'b', title: 'Booking', status: 'booked', booking_date: null, option_id: null, timeline_event_id: null, confirmation_ref: null, document_url: null, notes: null, vendor: null, ...over }) as Booking
const event = (over: Record<string, unknown>) => ({ id: 'e', title: 'Event', event_date: '2027-01-24', start_time: null, category: 'activity', participant_ids: null, metadata: null, place_id: null, location: null, source_option_id: null, ...over }) as unknown as TimelineEvent

function stayOn(today: string, over: Partial<StayInput> & { bookings?: Booking[] } = {}) {
  const places = [place('p1', 'Villa One'), place('p2', 'Lodge Two'), place('p3', 'Flat', null)]
  const events = (over.events as TimelineEvent[]) ?? []
  const bookings = over.bookings ?? [
    booking({ id: '1', title: 'Villa One', place_id: 'p1', booking_date: '2027-01-24', end_date: '2027-01-28' }),
    booking({ id: '2', title: 'Lodge hotel', place_id: 'p2', booking_date: '2027-01-28', end_date: '2027-01-31' }),
  ]
  return stayForNight({ trip, views: bookingViews({ bookings, events, places, sections: [] }), events, places, today, userId: 'me' })
}

describe('the stay of the night', () => {
  it('covers tonight, else the next, and the one being left on the last morning', () => {
    expect(stayOn('2027-01-24')?.name).toBe('Villa One')
    expect(stayOn('2027-01-27')?.name).toBe('Villa One')
    expect(stayOn('2027-01-28')?.name).toBe('Lodge Two')
    expect(stayOn('2027-01-20')?.name).toBe('Villa One')
    expect(stayOn('2027-01-31')?.name).toBe('Lodge Two')
    expect(stayOn('2027-02-02')).toBeNull()
  })
  it('turns over at midnight on the trip’s clock, whatever the phone’s', () => {
    const tokyo = { time_zone: 'Asia/Tokyo' }
    expect(stayOn(tripToday(tokyo, new Date('2027-01-27T14:59:00Z')))?.name).toBe('Villa One')
    expect(stayOn(tripToday(tokyo, new Date('2027-01-27T15:01:00Z')))?.name).toBe('Lodge Two')
  })
  it('lasts to the next stay or the end of the trip when no check-out is written; a stay may have no address', () => {
    const one = [booking({ title: 'Ski chalet', place_id: 'p3', booking_date: '2027-01-24' })]
    expect(stayOn('2027-01-29', { bookings: one })).toMatchObject({ name: 'Flat', address: null })
  })
  it('reads an accommodation entry on the plan, but not a check-out or somebody else’s room', () => {
    const events = [event({ id: 'in', title: 'Check in at Villa One', category: 'accommodation', place_id: 'p1' }), event({ id: 'out', title: 'Check out', category: 'accommodation', event_date: '2027-01-25' }), event({ id: 'sam', title: 'Sam’s hotel', category: 'accommodation', event_date: '2027-01-25', participant_ids: ['sam'] })]
    expect(stayOn('2027-01-26', { bookings: [], events })).toMatchObject({ name: 'Villa One', address: 'Villa One street 1' })
  })
  it('there is none without one', () => {
    expect(stayOn('2027-01-25', { bookings: [booking({ title: 'Ski and boot hire', booking_date: '2027-01-25' })] })).toBeNull()
  })
})

describe('bookings, tomorrow and arrivals', () => {
  const views = bookingViews({
    bookings: [booking({ id: '1', title: 'Hire', booking_date: '2027-01-26', confirmation_ref: 'REF-1003' }), booking({ id: '2', title: 'Later', booking_date: '2027-01-29', confirmation_ref: 'X' }), booking({ id: '3', title: 'Gone', status: 'cancelled', confirmation_ref: 'Y' }), booking({ id: '4', title: 'No day' })],
    events: [],
    places: [],
    sections: [],
  })
  it('lists every live booking by day, and today’s and tomorrow’s with a reference', () => {
    expect(views.map((v) => v.title)).toEqual(['Hire', 'Later', 'No day'])
    expect(bookingsSoon(views, '2027-01-25').map((v) => v.title)).toEqual(['Hire'])
    expect(bookingsSoon(views, '2027-01-27')).toEqual([])
  })
  it('says tomorrow’s first thing with its note, across a month end, leaving others’ own entries out', () => {
    const item = (over: Record<string, unknown>) => ({ id: 'i', eventId: null, stage: 'decided', date: '2027-02-01', startTime: null, allDay: false, description: null, ...over }) as unknown as PlanItem
    const events = [event({ id: 'sam', participant_ids: ['sam'] })]
    const line = tomorrowLine({
      items: [item({ title: 'Lunch', startTime: '12:00:00' }), item({ title: 'Course', startTime: '09:00:00', description: 'Bring a transceiver.\nMeet early.' }), item({ title: 'Sam’s massage', startTime: '07:00:00', eventId: 'sam' })],
      events,
      loose: [],
      today: '2027-01-31',
      userId: 'me',
    })
    expect(line).toEqual({ text: 'Tomorrow: 09:00 Course, and 1 more', note: 'Bring a transceiver.' })
    expect(tomorrowLine({ items: [], events, loose: [], today: '2027-01-31', userId: 'me' })).toBeNull()
  })
  it('names who arrives today, the first three', () => {
    const people = ['a', 'b', 'c', 'd', 'me'].map((id) => ({ user_id: id, user: { first_name: id.toUpperCase() } }))
    const arrive = (id: string, time: string) => event({ id, event_date: '2027-01-25', start_time: time, participant_ids: [id], metadata: { travel_details: true, direction: 'arrival' } })
    expect(arrivalsLine({ events: [arrive('b', '16:00:00'), arrive('a', '14:20:00')], people, today: '2027-01-25', userId: 'me' })).toBe('Arriving today: A, 14:20 · B, 16:00')
    expect(arrivalsLine({ events: ['a', 'b', 'c', 'd', 'me'].map((id) => arrive(id, '10:00')), people, today: '2027-01-25', userId: 'me' })).toContain('and 2 more')
    expect(arrivalsLine({ events: [], people, today: '2027-01-25', userId: 'me' })).toBeNull()
  })
})

describe('when "Good to have" shows', () => {
  it('from seven days before the start to the end of the last day', () => {
    expect(showsEssentials(trip, '2027-01-16')).toBe(false)
    expect(showsEssentials(trip, '2027-01-17')).toBe(true)
    expect(showsEssentials(trip, '2027-01-31')).toBe(true)
    expect(showsEssentials(trip, '2027-02-01')).toBe(false)
  })
  it('from the day before an earlier arrival of one’s own, and never later for a late one', () => {
    expect(essentialsFrom(trip.start_date, '2027-01-15')).toBe('2027-01-14')
    expect(showsEssentials(trip, '2027-01-13', '2027-01-15')).toBe(false)
    expect(showsEssentials(trip, '2027-01-14', '2027-01-15')).toBe(true)
    expect(showsEssentials(trip, '2027-01-17', '2027-01-26')).toBe(true)
  })
  it('goes by the trip’s clock: a Tokyo trip seen from London at 23:00 the evening before', () => {
    const tokyo = { time_zone: 'Asia/Tokyo' }
    expect(showsEssentials(trip, tripToday(tokyo, new Date('2027-01-16T14:00:00Z')))).toBe(false)
    expect(showsEssentials(trip, tripToday(tokyo, new Date('2027-01-16T23:00:00Z')))).toBe(true)
  })
  it('says nothing about "tomorrow" until the day before the start', () => {
    const loose = [{ date: '2027-01-20', title: 'Visa appointment', isStay: false }]
    const at = (today: string, date: string) => tomorrowLine({ items: [], events: [], loose: [{ ...loose[0], date }], today, userId: 'me', firstDay: trip.start_date })
    expect(at('2027-01-19', '2027-01-20')).toBeNull()
    expect(at('2027-01-23', '2027-01-24')?.text).toBe('Tomorrow: Visa appointment')
  })
})
