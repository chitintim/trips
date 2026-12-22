import { describe, expect, it } from 'vitest'
import { sortBookings } from './bookingList'

const NOW = Date.parse('2027-01-01T12:00:00Z')
const b = (id: string, cancellation_deadline: string | null, status = 'reserved') => ({ id, status, cancellation_deadline })

describe('sortBookings', () => {
  it('puts open money deadlines first (soonest first), then the rest in order, then cancelled ones', () => {
    const list = [b('none', null), b('gone', '2026-12-01T00:00:00Z'), b('later', '2027-02-01T00:00:00Z'), b('cancelled', '2027-01-02T00:00:00Z', 'cancelled'), b('soon', '2027-01-03T00:00:00Z', 'paid')]
    expect(sortBookings(list, NOW).map((x) => x.id)).toEqual(['soon', 'later', 'none', 'gone', 'cancelled'])
  })
})
