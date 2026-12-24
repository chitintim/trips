// @vitest-environment happy-dom
/** The exchange rate is asked for the day it is on the TRIP's calendar, not the phone's (131 note 2). */
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useYourCostModel } from './useYourCostModel'

const getFXRate = vi.hoisted(() => vi.fn(async () => ({ rate: 1 })))
vi.mock('../currency', () => ({ getFXRate }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u' } }) }))
vi.mock('./useTrip', () => ({ useParticipants: () => ({ data: [] }) }))
vi.mock('./usePlanning', () => ({ useSections: () => ({ data: [], isLoading: false }), useVotes: () => ({ data: [] }) }))
vi.mock('./useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('./useBookings', () => ({ useBookings: () => ({ data: [{ currency: 'JPY' }] }) }))
vi.mock('./useExpenses', () => ({ useExpenses: () => ({ data: { expenses: [] }, isLoading: false }) }))

afterEach(() => vi.useRealTimers())

describe('useYourCostModel', () => {
  it('asks for the rate of the trip’s day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 25 Jan in Tokyo, 24 Jan in Los Angeles and London.
    vi.setSystemTime(new Date('2027-01-24T20:00:00Z'))
    const client = new QueryClient()
    const trip = { id: 't', base_currency: 'GBP', time_zone: 'Asia/Tokyo', status: 'booking_details', start_date: '2027-02-01', end_date: '2027-02-08' } as never
    renderHook(() => useYourCostModel(trip), { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) })
    await waitFor(() => expect(getFXRate).toHaveBeenCalledWith('2027-01-25', 'JPY', 'GBP'))
  })
})
