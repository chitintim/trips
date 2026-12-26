// @vitest-environment happy-dom
// "Record a payment", removing it, and Undo for a deleted expense: the exact rpc payloads, what refreshes, who is emailed (only the existing "paid" event, once).
import { PERMIT } from '../../test/payPermit'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { act, waitFor } from '@testing-library/react'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderHookWithProviders } from '../../test/renderWithProviders'
import { queryKeys } from './queryKeys'
import { isRecordedByHand, overDebtFigures, useRecordPayment, useRemoveRecordedPayment } from './useRecordPayment'
import { restoreRefusalMessage, useRestoreExpense } from './useExpenseUndo'

const TRIP = 'trip-1'
const CID = '11111111-1111-4111-8111-111111111111'
const ARGS = { toUserId: 'sam', amountMajor: 40, clientId: CID, note: 'cash', method: 'Cash', paidOn: '2026-12-20', gate: PERMIT }

beforeEach(() => {
  resetSupabaseMock()
  supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: null })
})

describe('useRecordPayment', () => {
  it('sends the whole request in one rpc, with the id, and refreshes everything a payment changes', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 4000 }, error: null })
    const { result, queryClient } = renderHookWithProviders(() => useRecordPayment(TRIP))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await act(async () => {
      await result.current.mutateAsync(ARGS)
    })
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.rpc).toHaveBeenCalledWith('record_payment', {
      p_trip_id: TRIP, p_to_user: 'sam', p_amount: 40, p_note: 'cash', p_client_id: CID, p_from_user: null, p_method: 'Cash', p_paid_on: '2026-12-20', p_confirm_over: false, p_ask_duplicate: false,
    })
    await waitFor(() => expect(invalidate).toHaveBeenCalled())
    const keys = invalidate.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))
    for (const k of [queryKeys.settlements(TRIP), queryKeys.expenses(TRIP), queryKeys.activityFeed(TRIP), queryKeys.actions(TRIP)]) expect(keys).toContain(JSON.stringify(k))
  })

  it('"they paid me": the receiver is the caller, the payer is named, and nobody is emailed (it is confirmed at once)', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's2', status: 'confirmed', amount: 40, from_user_id: 'sam', to_user_id: 'me', replayed: false, owes_minor: 4000 }, error: null })
    const { result } = renderHookWithProviders(() => useRecordPayment(TRIP))
    await act(async () => {
      await result.current.mutateAsync({ ...ARGS, toUserId: 'me', fromUserId: 'sam', gate: undefined })
    })
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_to_user: 'me', p_from_user: 'sam' })
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it('the payer\'s record asks the receiver to confirm with the existing "paid" notice, once', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 4000 }, error: null })
    const { result } = renderHookWithProviders(() => useRecordPayment(TRIP))
    await act(async () => {
      await result.current.mutateAsync(ARGS)
    })
    await waitFor(() => expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1))
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith('payment-notice', { body: { settlement_id: 's1' } })
  })

  it('a replay (double tap, retry) sends no second notice, and the hook can be told to send none at all', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: true, owes_minor: null }, error: null })
    const a = renderHookWithProviders(() => useRecordPayment(TRIP))
    await act(async () => {
      await a.result.current.mutateAsync(ARGS)
    })
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's3', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 1 }, error: null })
    const b = renderHookWithProviders(() => useRecordPayment(TRIP, { notifyReceiver: false }))
    await act(async () => {
      await b.result.current.mutateAsync(ARGS)
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled()
  })

  it('"record it anyway" sends the flag', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 's1', status: 'marked_paid', amount: 40, from_user_id: 'me', to_user_id: 'sam', replayed: false, owes_minor: 0 }, error: null })
    const { result } = renderHookWithProviders(() => useRecordPayment(TRIP, { notifyReceiver: false }))
    await act(async () => {
      await result.current.mutateAsync({ ...ARGS, confirmOver: true })
    })
    expect(supabaseMock.rpc.mock.calls[0][1]).toMatchObject({ p_confirm_over: true })
  })

  it('an "over_debt" refusal keeps its hint and figures so the sheet can warn instead of failing', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'That is more than you owe', code: 'P0001', hint: 'over_debt', details: '{"owes_minor": 1000, "amount_minor": 4000}' } })
    const { result } = renderHookWithProviders(() => useRecordPayment(TRIP))
    let err: unknown
    await act(async () => {
      err = await result.current.mutateAsync(ARGS).catch((e) => e)
    })
    expect(overDebtFigures(err)).toEqual({ owesMinor: 1000, amountMinor: 4000 })
  })

  it('a function that is not live yet gives a plain "being updated" message', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Could not find the function public.record_payment', code: 'PGRST202' } })
    const { result } = renderHookWithProviders(() => useRecordPayment(TRIP))
    await act(async () => {
      await expect(result.current.mutateAsync(ARGS)).rejects.toThrow(/being updated/)
    })
  })
})

describe('useRemoveRecordedPayment', () => {
  it('removes by id and refreshes', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { removed: true, already: false }, error: null })
    const { result, queryClient } = renderHookWithProviders(() => useRemoveRecordedPayment(TRIP))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await act(async () => {
      await result.current.mutateAsync('s1')
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('delete_recorded_payment', { p_settlement_id: 's1' })
    await waitFor(() => expect(invalidate).toHaveBeenCalled())
  })
})

describe('useRestoreExpense (Undo)', () => {
  it('calls restore_expense with the expense id and refreshes the money screens', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: { restored: true, already: false, id: 'e1' }, error: null })
    const { result, queryClient } = renderHookWithProviders(() => useRestoreExpense(TRIP))
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await act(async () => {
      await result.current.mutateAsync('e1')
    })
    expect(supabaseMock.rpc).toHaveBeenCalledWith('restore_expense', { p_expense_id: 'e1' })
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3))
  })
  it('a frozen trip is refused in plain words', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'raw', code: 'P0001', hint: 'frozen' } })
    const { result } = renderHookWithProviders(() => useRestoreExpense(TRIP))
    let err: unknown
    await act(async () => {
      err = await result.current.mutateAsync('e1').catch((e) => e)
    })
    expect(restoreRefusalMessage(err)).toMatch(/frozen/)
    expect(restoreRefusalMessage(err)).not.toContain('raw')
  })
})

describe('restoreRefusalMessage / isRecordedByHand', () => {
  it('has a sentence for every hint the database gives, and never a raw message', () => {
    for (const hint of ['frozen', 'expired', 'not_allowed', 'too_old', 'person_gone', 'nothing_to_restore']) expect(restoreRefusalMessage({ hint, message: 'RAW' })).not.toContain('RAW')
    expect(restoreRefusalMessage({ message: 'boom' })).toBe("Couldn't put the expense back. Check your connection and try again.")
  })
  it('only the flag counts', () => {
    expect(isRecordedByHand({ id: 'a', recorded_adhoc: true })).toBe(true)
    expect(isRecordedByHand({ id: 'a', recorded_adhoc: false })).toBe(false)
    expect(isRecordedByHand({ id: 'a' })).toBe(false)
  })
})
