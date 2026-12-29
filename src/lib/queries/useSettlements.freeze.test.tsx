// @vitest-environment happy-dom
// Example hook test on the W1-A harness: freezing the balances sends the exact rpc payload and then refreshes
// every query that reads settlements (so the Money header and the to-do list never disagree with the frozen state).
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, waitFor } from '@testing-library/react'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderHookWithProviders } from '../../test/renderWithProviders'
import { queryKeys } from './queryKeys'
import { useFreezeSettlements, useUnfreezeSettlements } from './useSettlements'

const TRIP = 'trip-1'

beforeEach(() => resetSupabaseMock())

describe('useFreezeSettlements', () => {
  it('calls freeze_settlements with the snapshot, suggestions and known paid ids, then refreshes the settlement queries', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { inserted: 2, deleted_suggested: 1, skipped_duplicates: 0 }, error: null })
    const { result, queryClient } = renderHookWithProviders(() => useFreezeSettlements(TRIP))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')

    const vars = {
      snapshot: { currency: 'GBP', transactions: [] },
      suggestions: [{ from_user_id: 'a', to_user_id: 'b', amount: 1250, currency: 'GBP' }] as never,
      knownPaidIds: ['s1'],
    }
    let out: unknown
    await act(async () => {
      out = await result.current.mutateAsync(vars)
    })

    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.rpc).toHaveBeenCalledWith('freeze_settlements', {
      p_trip_id: TRIP,
      p_snapshot: vars.snapshot,
      p_suggestions: vars.suggestions,
      p_known_paid_ids: ['s1'],
    })
    expect(out).toEqual({ inserted: 2, deletedSuggested: 1, skippedDuplicates: 0 })

    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(5))
    const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey)
    expect(keys).toEqual([
      queryKeys.settlements(TRIP),
      queryKeys.tripDetail(TRIP),
      queryKeys.expenses(TRIP),
      queryKeys.activityFeed(TRIP),
      queryKeys.actions(TRIP),
    ])
  })

  it('shows the server message when the database refuses, and still refreshes', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Only organisers can freeze the balances', code: '42501' } })
    const { result, queryClient } = renderHookWithProviders(() => useFreezeSettlements(TRIP))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await act(async () => {
      await expect(result.current.mutateAsync({ snapshot: {}, suggestions: [], knownPaidIds: [] })).rejects.toThrow('Only organisers can freeze the balances')
    })
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(5))
  })
})

describe('useUnfreezeSettlements', () => {
  it('calls unfreeze_settlements for the trip', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: null })
    const { result } = renderHookWithProviders(() => useUnfreezeSettlements(TRIP))
    await act(async () => {
      await result.current.mutateAsync()
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('unfreeze_settlements', { p_trip_id: TRIP })
  })
})
