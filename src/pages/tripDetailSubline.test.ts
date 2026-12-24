import { describe, expect, it } from 'vitest'
import { tripDetailSubline } from './tripDetailSubline'

const trip = { status: 'booking_details' as const, start_date: '2027-01-24', end_date: '2027-01-31', time_zone: 'Asia/Tokyo' }

describe('tripDetailSubline', () => {
  it('says the dates are not decided, at every time, while the group is choosing', () => {
    const pending = { ...trip, chase_settings: { dates_pending: true } }
    for (const today of ['2027-01-08', '2027-01-25', '2027-02-10']) expect(tripDetailSubline(pending, today)).toBe('Dates not decided yet')
  })


  it.each([
    ['before', trip, '2027-01-08', '24–31 Jan · 16 days to go'],
    ['before, across months and years', { ...trip, start_date: '2026-12-28', end_date: '2027-01-04' }, '2026-08-30', '28 Dec – 4 Jan · 120 days to go'],
    ['finished, across years: the year matters', { ...trip, start_date: '2026-12-28', end_date: '2027-01-04' }, '2027-01-05', '28 Dec 2026 – 4 Jan 2027 · Finished'],
    ['the day before', trip, '2027-01-23', '24–31 Jan · 1 day to go'],
    ['the first day', trip, '2027-01-24', '24–31 Jan · starts today'],
    ['during', trip, '2027-01-25', 'Day 2 of 8 · Mon 25 Jan'],
    ['the last day', trip, '2027-01-31', 'Day 8 of 8 · Sun 31 Jan'],
    ['finished', trip, '2027-02-01', '24–31 Jan 2027 · Finished'],
    ['marked finished early', { ...trip, status: 'trip_completed' as const }, '2027-01-25', '24–31 Jan 2027 · Finished'],
    ['marked under way early', { ...trip, status: 'trip_ongoing' as const }, '2027-01-23', '24–31 Jan · Happening now'],
    ['a one-day trip, before', { ...trip, end_date: '2027-01-24' }, '2027-01-22', '24 Jan · 2 days to go'],
    ['a one-day trip, on the day', { ...trip, end_date: '2027-01-24' }, '2027-01-24', '24 Jan · starts today'],
    ['a one-day trip, after', { ...trip, end_date: '2027-01-24' }, '2027-01-25', '24 Jan 2027 · Finished'],
  ])('%s', (_name, t, today, words) => {
    expect(tripDetailSubline(t, today)).toBe(words)
  })

  it.each([
    ['Asia/Tokyo', 'Day 2 of 8 · Mon 25 Jan'],
    ['America/Los_Angeles', '24–31 Jan · starts today'],
  ])('reads a moment on the trip\u2019s calendar (%s)', (zone, words) => {
    expect(tripDetailSubline({ ...trip, time_zone: zone }, new Date('2027-01-24T20:00:00Z'))).toBe(words)
  })
})
