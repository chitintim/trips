import { describe, it, expect } from 'vitest'
import { matchParts, resultsFor, searchTrip, type SearchData } from './searchTrip'

/* eslint-disable @typescript-eslint/no-explicit-any -- rows carry only what search reads */
const booking = (over: any) => ({ id: 'b1', title: 'Ski hire', vendor: 'Powder Depot', confirmation_ref: 'REF-1003', booking_date: '2027-01-25', status: 'reserved', option_id: null, timeline_event_id: null, notes: null, ...over })
const event = (over: any) => ({ id: 'e1', title: 'Lift opens', event_date: '2027-01-25', location: null, description: null, place_id: null, source_option_id: null, ...over })
const data = (over: Partial<SearchData> = {}): SearchData => ({ today: '2027-01-24', ...over })
const rows = (q: string, d: SearchData) => searchTrip(q, d).flatMap((g) => g.results)

describe('searchTrip', () => {
  it('finds a booking by its reference, its title or its vendor, whatever the case', () => {
    const d = data({ bookings: [booking({})] })
    for (const q of ['ref-1003', 'HIRE', 'powder']) expect(rows(q, d).map((r) => r.title)).toEqual(['Ski hire'])
    expect(rows('ref-1003', d)[0].meta).toBe('Booking · REF-1003 · 25 Jan')
    // What the row does not otherwise show is added when it is what matched.
    expect(rows('depot', d)[0].meta).toBe('Booking · REF-1003 · 25 Jan · Powder Depot')
  })

  it('a booking with a plan item opens it; one without offers its reference to copy', () => {
    expect(rows('hire', data({ bookings: [booking({ timeline_event_id: 'e1' })], events: [event({})] }))[0]).toMatchObject({ target: { open: 'item:e1' }, copy: undefined })
    expect(rows('hire', data({ bookings: [booking({})] }))[0]).toMatchObject({ target: null, copy: { text: 'REF-1003' } })
  })

  it('ignores accents both ways, and every word must match somewhere', () => {
    const d = data({ places: [{ id: 'p1', name: 'Café Zürich', address: 'Hakuba village' } as any] })
    expect(rows('cafe zurich', d)).toHaveLength(1)
    expect(rows('zürich HAKUBA', d)).toHaveLength(1)
    expect(rows('zurich niseko', d)).toHaveLength(0)
    expect(rows('   ', d)).toHaveLength(0)
  })

  it('ranks a match at the start of a word first, then the date nearest today, and keeps the group order', () => {
    const d = data({
      events: [event({ id: 'far', title: 'Onsen', event_date: '2027-01-30' }), event({ id: 'inside', title: 'Bigonsen walk', event_date: '2027-01-24' }), event({ id: 'near', title: 'Onsen again', event_date: '2027-01-25' })],
      participants: [{ user_id: 'u', role: 'participant', active: true, user: { full_name: 'Onsen Sam' } } as any],
    })
    expect(rows('onsen', d).map((r) => r.key)).toEqual(['plan:near', 'plan:far', 'plan:inside', 'person:u'])
  })

  it('finds expenses by title, shop or payer, and notes by any line', () => {
    const d = data({
      expenses: [{ id: 'x1', description: 'Dinner', vendor_name: 'Izakaya Ten', payment_date: '2027-01-25', payer: { full_name: 'Olive Organiser' } } as any],
      notes: [{ id: 'n1', content: '**Bus**\nThe driver is Kenji', created_at: '2027-01-01T10:00:00Z', user: { full_name: 'Pat' } } as any],
    })
    for (const q of ['dinner', 'izakaya', 'olive']) expect(rows(q, d).map((r) => r.target)).toEqual([{ expense: 'x1' }])
    expect(rows('kenji', d)[0].meta).toContain('The driver is Kenji')
  })

  it('remembers by key and leaves out what has gone', () => {
    const d = data({ bookings: [booking({})] })
    expect(resultsFor(['booking:gone', 'booking:b1'], d).map((r) => r.key)).toEqual(['booking:b1'])
  })

  it('marks the matched letters on the original text, accents included', () => {
    expect(matchParts('Café Zürich', ['zur'])).toEqual([{ text: 'Café ', match: false }, { text: 'Zür', match: true }, { text: 'ich', match: false }])
  })

  it('searches 200 things in under 50 ms', () => {
    const d = data({ events: Array.from({ length: 200 }, (_, i) => event({ id: `e${i}`, title: `Run number ${i} down the mountain`, description: 'Meet by the gondola at the bottom station' })) })
    // The best of five: the limit is about the search, not about what else the machine is doing.
    const times = Array.from({ length: 5 }, () => {
      const started = performance.now()
      expect(rows('gondola mountain', d)).toHaveLength(200)
      return performance.now() - started
    })
    expect(Math.min(...times)).toBeLessThan(50)
  })
})
