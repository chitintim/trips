import { describe, it, expect } from 'vitest'
import { bucketAndSortTrips, invitationDisplayStatus } from './adminConsole'
import type { TripStatus } from '../../../types'

const NOW = new Date('2026-12-21T12:00:00Z')

describe('invitationDisplayStatus', () => {
  it('an account makes it completed, whatever the dates say', () => {
    expect(invitationDisplayStatus({ status: 'active', account_user_id: 'u1', expires_at: '2026-01-01T00:00:00Z' }, NOW)).toBe('completed')
    expect(invitationDisplayStatus({ status: 'completed' }, NOW)).toBe('completed')
  })
  it('an old code the database still calls active shows Expired', () => {
    expect(invitationDisplayStatus({ status: 'active', expires_at: '2026-12-01T00:00:00Z' }, NOW)).toBe('expired')
    expect(invitationDisplayStatus({ status: 'pending_verification', expires_at: '2026-12-20T00:00:00Z' }, NOW)).toBe('expired')
  })
  it('otherwise the stored status, defaulting to active', () => {
    expect(invitationDisplayStatus({ status: 'pending_verification', expires_at: '2027-01-01T00:00:00Z' }, NOW)).toBe('pending_verification')
    expect(invitationDisplayStatus({ status: 'active', expires_at: null }, NOW)).toBe('active')
    expect(invitationDisplayStatus({}, NOW)).toBe('active')
    expect(invitationDisplayStatus({ status: 'expired' }, NOW)).toBe('expired')
  })
})

describe('bucketAndSortTrips (effective stage)', () => {
  const trip = (id: string, status: TripStatus, start: string, end: string) => ({ id, status, start_date: start, end_date: end })
  it('buckets by effective stage and orders each bucket', () => {
    const trips = [
      trip('past-old', 'trip_completed', '2026-01-01', '2026-01-05'),
      trip('past-new', 'booked_awaiting_departure', '2026-11-01', '2026-11-05'), // dates over although never marked
      trip('now', 'booked_awaiting_departure', '2026-12-20', '2026-12-23'),
      trip('later', 'gathering_interest', '2027-03-01', '2027-03-05'),
      trip('soon', 'booking_details', '2027-01-10', '2027-01-12'),
    ]
    const b = bucketAndSortTrips(trips, '2026-12-21')
    expect(b.ongoing.map((t) => t.id)).toEqual(['now'])
    expect(b.upcoming.map((t) => t.id)).toEqual(['soon', 'later'])
    expect(b.past.map((t) => t.id)).toEqual(['past-new', 'past-old'])
    expect(b.ordered.map((t) => t.id)).toEqual(['now', 'soon', 'later', 'past-new', 'past-old'])
  })
  it('a trip someone marked completed stays past even if its dates are ahead', () => {
    const b = bucketAndSortTrips([trip('x', 'trip_completed', '2027-05-01', '2027-05-05')], '2026-12-21')
    expect(b.past.map((t) => t.id)).toEqual(['x'])
  })
  it('the end date itself still counts as ongoing', () => {
    expect(bucketAndSortTrips([trip('x', 'booked_awaiting_departure', '2026-12-18', '2026-12-21')], '2026-12-21').ongoing).toHaveLength(1)
  })
})
