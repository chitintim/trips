import { describe, expect, it } from 'vitest'
import { bookingDetails, sortBookings } from './bookingList'

const NOW = Date.parse('2027-01-01T12:00:00Z')
const b = (id: string, cancellation_deadline: string | null, status = 'reserved') => ({ id, status, cancellation_deadline })

describe('sortBookings', () => {
  it('puts open money deadlines first (soonest first), then the rest in order, then cancelled ones', () => {
    const list = [b('none', null), b('gone', '2026-12-01T00:00:00Z'), b('later', '2027-02-01T00:00:00Z'), b('cancelled', '2027-01-02T00:00:00Z', 'cancelled'), b('soon', '2027-01-03T00:00:00Z', 'paid')]
    expect(sortBookings(list, NOW).map((x) => x.id)).toEqual(['soon', 'later', 'none', 'gone', 'cancelled'])
  })
})

describe('bookingDetails: the words on a booking', () => {
  it('says "Not paid yet" or "Paid" as the editor does, then the one date that matters', () => {
    expect(bookingDetails({ status: 'reserved' }, { amount: '£300.00', date: '20 Feb', vendor: 'Alpico' })).toEqual(['Not paid yet\u00a0· £300.00', '20 Feb'])
    expect(bookingDetails({ status: 'paid' }, { date: '20 Feb', deadline: 'Free cancellation until 3 Jan' })).toEqual(['Paid', 'Free cancellation until 3 Jan'])
  })

  it('names the vendor or place only when there is nothing about money or dates', () => {
    expect(bookingDetails({ status: 'cancelled' }, { vendor: 'Alpico', place: 'Hakuba' })).toEqual(['Alpico'])
    expect(bookingDetails({ status: 'cancelled' }, { place: 'Hakuba' })).toEqual(['Hakuba'])
  })

  it('leaves "Cancelled" to the badge, and never shows a status it does not know', () => {
    expect(bookingDetails({ status: 'cancelled' }, { date: '20 Feb' })).toEqual(['20 Feb'])
    expect(bookingDetails({ status: 'on_hold' }, {})).toEqual([])
  })
})
