import { describe, expect, it } from 'vitest'
import { toZonedInput } from '../../../lib/time'
import { buildBookingColumns, buildBookingEvent, buildLinkedExpense, endDateProblem, type BookingFormFields } from './bookingSave'

const VALUES: BookingFormFields = {
  title: ' Chalet Marmottes ', vendor: ' Booking.com ', confirmationRef: '', amount: '300', currency: 'EUR', bookingDate: '2027-01-10', endDate: '',
  cancellationDeadline: '2027-01-03T17:00', refundable: true, status: 'reserved', notes: '', optionId: '', placeId: null,
}

describe('buildBookingColumns', () => {
  it('a new booking carries the trip and every field, with the deadline read on the trip clock', () => {
    const c = buildBookingColumns(VALUES, { baseCurrency: 'GBP', tripZone: 'Asia/Tokyo', tripId: 't1', editing: false, seedDeadline: '' })
    expect(c).toMatchObject({ trip_id: 't1', title: 'Chalet Marmottes', vendor: 'Booking.com', amount: 300, currency: 'EUR', booking_date: '2027-01-10', refundable: true, notes: null, option_id: null })
    // 17:00 in Tokyo is 08:00 UTC, whatever zone this machine is in
    expect(c.cancellation_deadline).toBe('2027-01-03T08:00:00.000Z')
  })

  it('an edit that did not touch the deadline does not send it (the old code moved it by the viewer\'s UTC offset on every save)', () => {
    const stored = '2027-01-03T08:00:00.000Z'
    const seed = toZonedInput(stored, 'Asia/Tokyo')
    expect(seed).toBe('2027-01-03T17:00')
    const unchanged = buildBookingColumns({ ...VALUES, cancellationDeadline: seed, title: 'Renamed' }, { baseCurrency: 'GBP', tripZone: 'Asia/Tokyo', editing: true, seedDeadline: seed })
    expect('cancellation_deadline' in unchanged).toBe(false)
    expect('trip_id' in unchanged).toBe(false)
    const changed = buildBookingColumns({ ...VALUES, cancellationDeadline: '2027-01-04T09:30' }, { baseCurrency: 'GBP', tripZone: 'Asia/Tokyo', editing: true, seedDeadline: seed })
    expect(changed.cancellation_deadline).toBe('2027-01-04T00:30:00.000Z')
    const cleared = buildBookingColumns({ ...VALUES, cancellationDeadline: '' }, { baseCurrency: 'GBP', tripZone: 'Asia/Tokyo', editing: true, seedDeadline: seed })
    expect(cleared.cancellation_deadline).toBeNull()
  })

  it('an empty amount is null and an empty currency falls back to the trip currency', () => {
    const c = buildBookingColumns({ ...VALUES, amount: '', currency: '' }, { baseCurrency: 'GBP', tripZone: 'Europe/London', tripId: 't', editing: false, seedDeadline: '' })
    expect([c.amount, c.currency]).toEqual([null, 'GBP'])
  })
})

describe('end date', () => {
  const opts = { baseCurrency: 'GBP', tripZone: 'Europe/London', tripId: 't', seedDeadline: '' }

  it('is left out of a new booking unless set', () => {
    expect('end_date' in buildBookingColumns(VALUES, { ...opts, editing: false })).toBe(false)
    expect(buildBookingColumns({ ...VALUES, endDate: '2027-01-12' }, { ...opts, editing: false }).end_date).toBe('2027-01-12')
  })

  it('on an edit is sent only when changed, and as null when cleared', () => {
    const edit = (endDate: string, seedEndDate: string) => buildBookingColumns({ ...VALUES, endDate }, { ...opts, editing: true, seedEndDate })
    expect('end_date' in edit('', '')).toBe(false)
    expect('end_date' in edit('2027-01-12', '2027-01-12')).toBe(false)
    expect(edit('2027-01-13', '2027-01-12').end_date).toBe('2027-01-13')
    expect(edit('', '2027-01-12').end_date).toBeNull()
  })

  it('must not be before the start date, or be set without one', () => {
    expect(endDateProblem('2027-01-10', '')).toBeNull()
    expect(endDateProblem('2027-01-10', '2027-01-10')).toBeNull()
    expect(endDateProblem('2027-01-10', '2027-01-09')).toMatch(/on or after/)
    expect(endDateProblem('', '2027-01-09')).toMatch(/before the end date/)
  })
})

describe('buildBookingEvent', () => {
  it('is on the booking date with the id the sheet made', () => {
    expect(buildBookingEvent('ev-1', VALUES, 'Chamonix')).toEqual({ id: 'ev-1', title: 'Chalet Marmottes', event_date: '2027-01-10', location: 'Chamonix', place_id: null, description: 'Booked with Booking.com' })
  })
})

describe('buildLinkedExpense', () => {
  const base = { id: 'ex-1', description: 'Chalet', amount: 100, currency: 'GBP', date: '2027-01-10', placeId: null, vendor: null, paidBy: 'u1' }

  it('splits in minor units with the largest remainder, so the shares add up exactly', () => {
    const e = buildLinkedExpense({ ...base, splitUserIds: ['u1', 'u2', 'u3'] })
    expect(e.splits.map((s) => s.amount)).toEqual([33.34, 33.33, 33.33])
    expect(Math.round((e.splits as Array<{ amount: number }>).reduce((a, s) => a + s.amount * 100, 0))).toBe(10000)
    expect(e.id).toBe('ex-1')
    expect(e.expense).toMatchObject({ paid_by: 'u1', payment_date: '2027-01-10', category: 'other', participant_ids: ['u1', 'u2', 'u3'] })
  })

  it('a currency with no decimals splits whole units', () => {
    const e = buildLinkedExpense({ ...base, amount: 1000, currency: 'JPY', splitUserIds: ['u1', 'u2', 'u3'] })
    expect(e.splits.map((s) => s.amount)).toEqual([334, 333, 333])
  })

  it('falls back to the payer alone when nobody else is in, and carries an exchange rate only when given', () => {
    const solo = buildLinkedExpense({ ...base, splitUserIds: [] })
    expect(solo.splits).toEqual([{ user_id: 'u1', amount: 100, split_type: 'equal' }])
    expect('fx_rate' in solo.expense).toBe(false)
    const foreign = buildLinkedExpense({ ...base, splitUserIds: ['u1'], fx: { fx_rate: 0.85, fx_rate_date: '2027-01-10', base_currency_amount: 85, rate_source: 'frankfurter' } })
    expect(foreign.expense).toMatchObject({ fx_rate: 0.85, base_currency_amount: 85 })
  })
})
