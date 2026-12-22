/**
 * Money lockdown (20261223150000 / 160000): every change to money is one database function call, and no table is written. These are the paths that used to
 * write tables directly.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useMutation: (opts: unknown) => opts,
  useQuery: (opts: unknown) => opts,
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}))
vi.mock('../reportError', () => ({ reportError: vi.fn() }))
vi.mock('./makeOptimisticMutation', () => ({ useOptimisticMutation: (opts: unknown) => opts }))
const notify = vi.fn()
vi.mock('./notifyPaymentEvent', () => ({
  notifyPaymentEventAndRefresh: (...a: unknown[]) => notify(...a),
  invokePaymentNotice: vi.fn(),
  shouldNotifyPaymentEvent: () => 'paid',
}))

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
let rpcResult: { data: unknown; error: { message: string; code?: string; hint?: string } | null }
const tableCalls: string[] = []

vi.mock('../supabase', () => ({
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args })
      return Promise.resolve(rpcResult)
    },
    from: (table: string) => {
      tableCalls.push(table)
      return { insert: async () => ({ error: null }) }
    },
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
  },
}))

import { useCreateItemizedExpense, useConvertFromItemizedExpense } from './useExpenses'
import { useUpdateSettlementStatus, useSettleOnBehalf, useReceiverDisputeReceipt, useRetractPayment, useCreateSettlementCarryover, type Settlement } from './useSettlements'

type Config<TVars, TOut = unknown> = { mutationFn: (vars: TVars) => Promise<TOut> }
const as = <TVars,>(hook: unknown) => hook as Config<TVars>
const row = { id: 's1', status: 'marked_paid', to_user_id: 'you', from_user_id: 'me', currency: 'GBP', amount: 10 } as unknown as Settlement

beforeEach(() => {
  rpcCalls.length = 0
  tableCalls.length = 0
  notify.mockClear()
  rpcResult = { data: { payment: row, changed: true }, error: null }
})

describe('itemised receipts', () => {
  it('creates the expense, items and link in one call, keeping the id for a retry', async () => {
    rpcResult = { data: { id: 'cid', code: 'ABCD2345', description: 'Dinner', replayed: false }, error: null }
    const out = await as<unknown>(useCreateItemizedExpense('t1')).mutationFn({ expense: { description: 'Dinner' }, lineItems: [{ name_original: 'Soup' }], allocationCode: 'ABCD2345', clientId: 'cid' })
    expect(out).toMatchObject({ id: 'cid' })
    expect(rpcCalls).toEqual([
      { fn: 'create_itemised_expense', args: { p_expense: { description: 'Dinner', trip_id: 't1' }, p_lines: [{ name_original: 'Soup' }], p_code: 'ABCD2345', p_client_id: 'cid' } },
    ])
    expect(tableCalls).toEqual([])
  })

  it('converts back to a plain split in one call, with the stamp and without undefined keys', async () => {
    await as<unknown>(useConvertFromItemizedExpense('t1')).mutationFn({ expenseId: 'e1', expense: { amount: 10, fx_rate: undefined }, splits: [], expectedUpdatedAt: 'T0' })
    expect(rpcCalls).toEqual([{ fn: 'convert_to_plain_expense', args: { p_expense_id: 'e1', p_expense: { amount: 10 }, p_splits: [], p_expected_updated_at: 'T0' } }])
    expect(tableCalls).toEqual([])
  })

  it('a refusal reaches the screen with its hint', async () => {
    rpcResult = { data: null, error: { message: 'Items have been claimed', code: 'P0001', hint: 'has_claims' } }
    await expect(as<unknown>(useConvertFromItemizedExpense('t1')).mutationFn({ expenseId: 'e1', expense: {}, splits: [], expectedUpdatedAt: 'T0' })).rejects.toMatchObject({ hint: 'has_claims' })
  })
})

describe('payments', () => {
  it('mark paid: from "suggested", with only the details given; emails once', async () => {
    await as<unknown>(useUpdateSettlementStatus('t1')).mutationFn({ settlementId: 's1', status: 'marked_paid', payment_method: 'cash' })
    expect(rpcCalls).toEqual([{ fn: 'set_payment_status', args: { p_settlement_id: 's1', p_from: 'suggested', p_to: 'marked_paid', p_details: { payment_method: 'cash' } } }])
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1))
    expect(tableCalls).toEqual([])
  })

  it('already done (a double tap): no second email', async () => {
    rpcResult = { data: { payment: row, changed: false }, error: null }
    await as<unknown>(useUpdateSettlementStatus('t1')).mutationFn({ settlementId: 's1', status: 'marked_paid' })
    await as<unknown>(useReceiverDisputeReceipt('t1')).mutationFn('s1')
    await as<unknown>(useRetractPayment('t1')).mutationFn('s1')
    await Promise.resolve()
    expect(notify).not.toHaveBeenCalled()
  })

  it('"it has not arrived" and "I have not paid yet"', async () => {
    await as<unknown>(useReceiverDisputeReceipt('t1')).mutationFn('s1')
    await as<unknown>(useRetractPayment('t1')).mutationFn('s1')
    expect(rpcCalls.map((c) => c.fn)).toEqual(['dispute_payment', 'set_payment_status'])
    expect(rpcCalls[1].args).toMatchObject({ p_from: 'marked_paid', p_to: 'suggested' })
    expect(tableCalls).toEqual([])
  })

  it('settling on someone’s behalf moves from the status seen and logs the attribution', async () => {
    rpcResult = { data: { payment: { ...row, status: 'confirmed' }, changed: true }, error: null }
    await as<unknown>(useSettleOnBehalf('t1')).mutationFn({ settlement: { ...row, status: 'suggested' }, to: 'confirmed', actorId: 'org', payerName: 'A', receiverName: 'B' })
    expect(rpcCalls[0].args).toMatchObject({ p_from: 'suggested', p_to: 'confirmed' })
    expect(tableCalls).toEqual(['activity_feed'])
  })

  it('bringing a balance over calls the function', async () => {
    await as<unknown>(useCreateSettlementCarryover('t1')).mutationFn({ source_trip_id: 't0', from_user_id: 'a', to_user_id: 'b', amount: 5, currency: 'GBP' })
    expect(rpcCalls).toEqual([{ fn: 'add_settlement_carryover', args: { p_trip_id: 't1', p_source_trip_id: 't0', p_from_user_id: 'a', p_to_user_id: 'b', p_amount: 5, p_currency: 'GBP' } }])
    expect(tableCalls).toEqual([])
  })
})
