/**
 * applyAction create_expense_draft: the assistant's expense is saved by ONE save_expense call (the expense and its splits together, all or nothing, so there
 * is no orphaned expense to roll back), dated by the person's own calendar day, and approving the same proposal twice makes one expense.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = []
let rpcResult: { data: unknown; error: { message: string; code?: string; hint?: string } | null } = { data: { id: 'exp-1', created: true, replayed: false, updated_at: 'T1' }, error: null }
const tableCalls: string[] = []

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args })
      return Promise.resolve(rpcResult)
    },
    from: (table: string) => {
      tableCalls.push(table)
      throw new Error('the expense must not be written directly')
    },
  },
}))
vi.mock('../../../lib/fx/fetchRate', () => ({ fetchRate: vi.fn() }))

import { applyAction } from './applyProposal'
import { fetchRate } from '../../../lib/fx/fetchRate'
import type { ProposedAction } from '../../../shared/contracts/aiProposal'

const ctx = { tripId: 'trip-1', userId: 'alice', baseCurrency: 'GBP' }

const action = {
  type: 'create_expense_draft',
  idempotency_key: 'k1',
  description: 'Dinner',
  amount: 100,
  currency: 'GBP',
  participant_ids: ['alice', 'bob'],
} as unknown as ProposedAction

beforeEach(() => {
  rpcCalls.length = 0
  tableCalls.length = 0
  rpcResult = { data: { id: 'exp-1', created: true, replayed: false, updated_at: 'T1' }, error: null }
  vi.mocked(fetchRate).mockReset()
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

describe('applyAction create_expense_draft', () => {
  it('same-currency create: one save_expense call with the expense, null fx fields and the equal splits', async () => {
    const result = await applyAction(action, ctx)
    expect(result).toEqual({ table: 'expenses', id: 'exp-1' })
    expect(tableCalls).toEqual([])
    expect(rpcCalls).toHaveLength(1)
    const args = rpcCalls[0].args as { p_expense: Record<string, unknown>; p_splits: Array<Record<string, unknown>>; p_client_id: string }
    expect(args.p_expense).toMatchObject({ trip_id: 'trip-1', description: 'Dinner', amount: 100, currency: 'GBP', paid_by: 'alice', participant_ids: ['alice', 'bob'], fx_rate: null })
    expect(args.p_splits.map((s) => [s.user_id, s.amount, s.base_currency_amount])).toEqual([['alice', 50, null], ['bob', 50, null]])
    expect(args.p_client_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('a failure from the database is thrown with its message and nothing is left to roll back', async () => {
    rpcResult = { data: null, error: { message: 'The split adds up to 99 but the expense is 100.', code: '22023', hint: 'splits_dont_add_up' } }
    await expect(applyAction(action, ctx)).rejects.toThrow('The split adds up to 99')
    expect(tableCalls).toEqual([])
  })

  it("with no date on the proposal the expense is dated the person's own day, not the UTC day", async () => {
    // 00:30 on 3 December in Tokyo is still 2 December in UTC
    vi.setSystemTime(new Date('2026-12-02T15:30:00Z'))
    const tz = process.env.TZ
    process.env.TZ = 'Asia/Tokyo'
    try {
      await applyAction(action, ctx)
      const date = (rpcCalls[0].args.p_expense as Record<string, unknown>).payment_date
      expect(date).toBe('2026-12-03')
    } finally {
      process.env.TZ = tz
    }
  })

  it('a date on the proposal is kept as it is', async () => {
    await applyAction({ ...(action as object), payment_date: '2026-11-30' } as unknown as ProposedAction, ctx)
    expect((rpcCalls[0].args.p_expense as Record<string, unknown>).payment_date).toBe('2026-11-30')
  })

  it('a proposal whose key is a uuid is saved under that id, so approving it twice is one expense', async () => {
    const keyed = { ...(action as object), idempotency_key: '5b1f0c52-3a6e-4a52-9c1e-0d2a7a3f9b10' } as unknown as ProposedAction
    await applyAction(keyed, ctx)
    await applyAction(keyed, ctx)
    expect(rpcCalls.map((c) => c.args.p_client_id)).toEqual(['5b1f0c52-3a6e-4a52-9c1e-0d2a7a3f9b10', '5b1f0c52-3a6e-4a52-9c1e-0d2a7a3f9b10'])
  })

  it('a foreign-currency proposal with no rate to be found is not saved, and says why', async () => {
    vi.mocked(fetchRate).mockResolvedValue(null)
    await expect(applyAction({ ...(action as object), currency: 'EUR' } as unknown as ProposedAction, ctx)).rejects.toThrow(/exchange rate/)
    expect(rpcCalls).toEqual([])
  })

  it('a foreign-currency proposal with a rate carries the rate and the converted amounts', async () => {
    vi.mocked(fetchRate).mockResolvedValue({ rate: 0.8, date: '2026-12-01', from: 'EUR', to: 'GBP', source: 'frankfurter' })
    await applyAction({ ...(action as object), currency: 'EUR' } as unknown as ProposedAction, ctx)
    const args = rpcCalls[0].args as { p_expense: Record<string, unknown>; p_splits: Array<Record<string, unknown>> }
    expect(args.p_expense).toMatchObject({ fx_rate: 0.8, base_currency_amount: 80, rate_source: 'frankfurter' })
    expect(args.p_splits.map((s) => s.base_currency_amount)).toEqual([40, 40])
  })
})
