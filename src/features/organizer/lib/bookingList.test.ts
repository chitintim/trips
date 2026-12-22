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
  const booking = { status: 'reserved', vendor: null, confirmation_ref: null, refundable: false, expense_id: null, timeline_event_id: null }

  it('says "Not paid yet" or "Paid" as the editor does, then what it is linked to', () => {
    expect(bookingDetails({ ...booking, expense_id: 'e', timeline_event_id: 't' }, { amount: '£300.00' })).toEqual(['Not paid yet · £300.00', 'Expense linked · On the plan'])
    expect(bookingDetails({ ...booking, status: 'paid', confirmation_ref: 'ABC123', refundable: true }, {})).toEqual(['Paid · ref ABC123', 'refundable'])
  })

  it('leaves "Cancelled" to the badge, and never shows a status it does not know', () => {
    expect(bookingDetails({ ...booking, status: 'cancelled' }, { date: '20 Feb' })).toEqual(['20 Feb'])
    expect(bookingDetails({ ...booking, status: 'on_hold' }, {})).toEqual([])
  })
})
