// @vitest-environment happy-dom
/** Whether the trip is finished is asked on the trip's own calendar, as the header does (review 131, note 2). */
import { afterEach, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('./useTrip', () => ({ useParticipants: () => ({ data: [] }) }))
vi.mock('./usePlanning', () => ({ useSections: () => ({ data: [], isLoading: false }), useVotes: () => ({ data: [] }) }))
vi.mock('./useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('./useBookings', () => ({ useBookings: () => ({ data: [] }) }))
vi.mock('./useExpenses', () => ({ useExpenses: () => ({ data: { expenses: [] }, isLoading: false }) }))
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }))

import { useYourCostModel } from './useYourCostModel'
import type { Trip } from '../../types'

afterEach(() => vi.useRealTimers())

const trip = (time_zone: string) => ({ id: 't', start_date: '2027-01-18', end_date: '2027-01-24', status: 'trip_ongoing', base_currency: 'GBP', time_zone }) as unknown as Trip

it.each([
  ['Asia/Tokyo', '2027-01-24T20:00:00Z', true],
  ['America/Los_Angeles', '2027-01-25T02:00:00Z', false],
])('in %s at %s the trip counts as finished: %s', (zone, at, finished) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(at))
  expect(renderHook(() => useYourCostModel(trip(zone))).result.current.model?.note != null).toBe(finished)
})
