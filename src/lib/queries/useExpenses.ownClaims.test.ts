/**
 * A person's own claims are saved through `set_my_receipt_claims` (the server computes the amounts) and nothing else: the old direct table writes with
 * amounts worked out in the browser are gone. A refusal throws with its hint and the screen is refetched either way. react-query is mocked to hand back
 * its config so the mutation functions can be called directly.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()
const tableCalls: string[] = []
const invalidateQueries = vi.fn()

vi.mock('@tanstack/react-query', () => ({
  useMutation: (opts: unknown) => opts,
  useQuery: () => ({}),
  useQueryClient: () => ({ invalidateQueries }),
}))
vi.mock('../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), from: (t: string) => { tableCalls.push(t); throw new Error('no direct table access expected') } } }))

import { buildOwnClaimLines, useSetMyReceiptClaims } from './useExpenses'
import * as useExpensesModule from './useExpenses'

type Vars = { expenseId: string; claims: Array<{ line_item_id: string; quantity_claimed: number }>; lineItemIds: string[] }
type Opts = { mutationFn: (v: Vars) => Promise<unknown>; onSettled: (d: unknown, e: unknown, v: Vars) => void }
const opts = () => (useSetMyReceiptClaims as unknown as () => Opts)()
const vars: Vars = { expenseId: 'e1', claims: [{ line_item_id: 'l1', quantity_claimed: 2 }], lineItemIds: ['l1', 'l2'] }

beforeEach(() => {
  rpc.mockReset()
  invalidateQueries.mockReset()
  tableCalls.length = 0
})

describe('buildOwnClaimLines', () => {
  it('sends quantities only; touched lines with no claim go as 0 (take me off)', () => {
    expect(buildOwnClaimLines([{ line_item_id: 'l1', quantity_claimed: 2 }], ['l1', 'l2'])).toEqual([
      { line_item_id: 'l1', quantity: 2 },
      { line_item_id: 'l2', quantity: 0 },
    ])
  })
  it('never sends an amount (the server computes it)', () => {
    const lines = buildOwnClaimLines([{ line_item_id: 'l1', quantity_claimed: 1, amount_owed: 5 } as never], ['l1'])
    expect(JSON.stringify(lines)).not.toMatch(/amount/)
  })
})

describe('useSetMyReceiptClaims', () => {
  it('uses set_my_receipt_claims and writes no table directly', async () => {
    rpc.mockResolvedValue({ data: {}, error: null })
    await opts().mutationFn(vars)
    expect(rpc).toHaveBeenCalledWith('set_my_receipt_claims', { p_expense_id: 'e1', p_lines: [{ line_item_id: 'l1', quantity: 2 }, { line_item_id: 'l2', quantity: 0 }] })
    expect(tableCalls).toEqual([])
  })

  it('there is no direct-write fallback any more, even when the function is missing', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.set_my_receipt_claims' } })
    await expect(opts().mutationFn(vars)).rejects.toThrow(/Could not find the function/)
    expect(tableCalls).toEqual([])
    expect('useSaveItemClaims' in useExpensesModule).toBe(false)
  })

  it('a refusal throws with its hint and writes nothing', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'raw', hint: 'frozen' } })
    const err = await opts().mutationFn(vars).catch((e) => e)
    expect((err as { hint?: string }).hint).toBe('frozen')
    expect(tableCalls).toEqual([])
  })

  it('refetches the claim page and the trip after a refusal, and the claim page after a success', () => {
    opts().onSettled(undefined, Object.assign(new Error('x'), { hint: 'frozen' }), vars)
    const keys = invalidateQueries.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey ?? 'predicate'))
    expect(keys).toContain(JSON.stringify(['claimLink']))
    expect(invalidateQueries.mock.calls.length).toBeGreaterThanOrEqual(5)
    invalidateQueries.mockReset()
    opts().onSettled({}, null, vars)
    expect(invalidateQueries.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey?: unknown }).queryKey ?? 'predicate'))).toContain(JSON.stringify(['claimLink']))
  })
})
