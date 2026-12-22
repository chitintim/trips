import { describe, expect, it } from 'vitest'
import { tripWhen } from './tripWhen'

const trip = { status: 'booking_details' as const, start_date: '2027-01-24', end_date: '2027-01-31' }

describe('tripWhen', () => {
  it.each([
    ['2027-01-08', '16 days to go'],
    ['2027-01-23', '1 day to go'],
    ['2027-01-24', 'Day 1 of 8'],
    ['2027-01-25', 'Day 2 of 8'],
    ['2027-01-31', 'Day 8 of 8'],
    ['2027-02-01', ''],
  ])('on %s says "%s"', (today, words) => expect(tripWhen(trip, today)).toBe(words))

  it('a trip marked under way before its dates is happening now', () => {
    expect(tripWhen({ ...trip, status: 'trip_ongoing' }, '2027-01-20')).toBe('Happening now')
  })
})
