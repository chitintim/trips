// @vitest-environment happy-dom
// Offering a place goes through offer_waitlist_place (the database decides whether a place is free); withdrawing through withdraw_waitlist_offer.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderHookWithProviders } from '../../../test/renderWithProviders'
import { useOfferWaitlistSpot, useClearWaitlistOffer } from './useWaitlistOffer'

beforeEach(() => resetSupabaseMock())

describe('waitlist offer hooks', () => {
  it('offers through offer_waitlist_place and refreshes the people', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { expires_at: '2027-03-03T10:00:00Z' }, error: null })
    const { result, queryClient } = renderHookWithProviders(() => useOfferWaitlistSpot('trip-1'))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await act(async () => {
      await result.current.mutateAsync({ userId: 'u2' })
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('offer_waitlist_place', { p_trip_id: 'trip-1', p_user_id: 'u2' })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trip', 'trip-1', 'participants'] })
  })

  it("shows the database's plain refusal when no place is free", async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'No place is free yet, so there is nothing to offer' } })
    const { result } = renderHookWithProviders(() => useOfferWaitlistSpot('trip-1'))
    await act(async () => {
      await expect(result.current.mutateAsync({ userId: 'u2' })).rejects.toThrow('No place is free yet')
    })
  })

  it('withdraws through withdraw_waitlist_offer', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: null })
    const { result } = renderHookWithProviders(() => useClearWaitlistOffer('trip-1'))
    await act(async () => {
      await result.current.mutateAsync('u2')
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('withdraw_waitlist_offer', { p_trip_id: 'trip-1', p_user_id: 'u2' })
  })
})
