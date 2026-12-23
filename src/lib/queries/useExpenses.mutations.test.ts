/**
 * Money-path safety tests for the expense mutation hooks. An expense and its splits are saved by ONE database call (save_expense): all or nothing, so
 * there is no half-saved expense to clean up; a repeat of the same save carries the same id (so it can only ever be one expense); an edit carries the
 * stamp it was opened with and sends the splits as the whole new split.
 *
 * react-query's useMutation is mocked to hand back its config so the mutationFn can be exercised directly (node environment, no renderHook).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tanstack/react-query', () => ({
  useMutation: (opts: unknown) => opts,
  useQuery: (opts: unknown) => opts,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('../reportError', () => ({ reportError: vi.fn() }))

type RpcCall = { fn: string; args: Record<string, unknown> }
const rpcCalls: RpcCall[] = []
let rpcResult: { data: unknown; error: { message: string; code?: string; hint?: string } | null } = { data: { id: 'exp-1', created: true, replayed: false, updated_at: 'T1' }, error: null }

const tableCalls: string[] = []

vi.mock('../supabase', () => ({
  supabase: {
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args })
      return Promise.resolve(rpcResult)
    },
    // no money write may go to a table: any attempt is recorded
    from: (table: string) => {
      tableCalls.push(table)
      return {}
    },
  },
}))

import { emptyWizardDraft } from '../../features/expenses/editor/wizardState'
import type { ExpenseEdit } from '../../features/expenses/editor/editorWrites'
import { useCreateExpense, useUpdateExpense, useDeleteExpense, fetchAll, saveExpense, type SplitRow } from './useExpenses'

type MutationConfig<TVars> = { mutationFn: (vars: TVars) => Promise<unknown>; onError?: (err: unknown) => void }

const splits: SplitRow[] = [
  { user_id: 'alice', amount: 50, split_type: 'equal' },
  { user_id: 'bob', amount: 50, split_type: 'equal' },
]

beforeEach(() => {
  rpcCalls.length = 0
  tableCalls.length = 0
  rpcResult = { data: { id: 'exp-1', created: true, replayed: false, updated_at: 'T1' }, error: null }
})

describe('useCreateExpense: one all-or-nothing call', () => {
  const vars = { expense: { description: 'Dinner', amount: 100, currency: 'GBP', paid_by: 'alice', payment_date: '2026-12-20' }, splits }

  it('writes the expense and the splits in a single save_expense call and no table directly', async () => {
    const hook = useCreateExpense('trip-1') as unknown as MutationConfig<typeof vars & { clientId?: string }>
    const out = await hook.mutationFn({ ...vars, clientId: 'cid-1' })
    expect(out).toMatchObject({ id: 'exp-1', description: 'Dinner' })
    expect(rpcCalls).toHaveLength(1)
    expect(rpcCalls[0]).toMatchObject({ fn: 'save_expense', args: { p_client_id: 'cid-1', p_expected_updated_at: null } })
    expect(rpcCalls[0].args.p_expense).toMatchObject({ trip_id: 'trip-1', description: 'Dinner' })
    expect((rpcCalls[0].args.p_splits as unknown[]).length).toBe(2)
    expect(tableCalls).toEqual([])
  })

  it('a double tap with the same clientId sends the same id twice, so the database makes one expense', async () => {
    const hook = useCreateExpense('trip-1') as unknown as MutationConfig<typeof vars & { clientId?: string }>
    await Promise.all([hook.mutationFn({ ...vars, clientId: 'cid-1' }), hook.mutationFn({ ...vars, clientId: 'cid-1' })])
    expect(rpcCalls.map((c) => c.args.p_client_id)).toEqual(['cid-1', 'cid-1'])
  })

  it('a failure throws the database message and hint, leaves nothing to clean up, and does not delete anything', async () => {
    rpcResult = { data: null, error: { message: 'Balances are frozen', code: 'P0001', hint: 'frozen' } }
    const hook = useCreateExpense('trip-1') as unknown as MutationConfig<typeof vars>
    await expect(hook.mutationFn(vars)).rejects.toMatchObject({ message: 'Balances are frozen', hint: 'frozen', code: 'P0001' })
    expect(tableCalls).toEqual([])
  })

  it('a missing function (the front end shipped before the database) says so in plain words', async () => {
    rpcResult = { data: null, error: { message: 'Could not find the function public.save_expense', code: 'PGRST202' } }
    const hook = useCreateExpense('trip-1') as unknown as MutationConfig<typeof vars>
    await expect(hook.mutationFn(vars)).rejects.toThrow(/being updated/)
  })
})

describe('useUpdateExpense: edits send the stamp and the whole split', () => {
  const draft = { ...emptyWizardDraft({ today: '2026-12-20', baseCurrency: 'GBP', currentUserId: 'alice', allParticipantIds: ['alice', 'bob'] }), description: 'Dinner v2', amount: '100' }
  const noFx = { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }
  const vars: ExpenseEdit = { kind: 'plain', expenseId: 'exp-1', draft, amountMajor: 100, receiptUrl: null, fx: { send: null, forSplits: noFx }, baseCurrency: 'GBP', includeParticipantIds: false, expectedUpdatedAt: '2026-12-20T10:00:00+00:00' }

  it('sends the expense id as the client id, the stamp, only the keys given, and the whole new split', async () => {
    const hook = useUpdateExpense('trip-1') as unknown as MutationConfig<typeof vars>
    await hook.mutationFn(vars)
    expect(rpcCalls[0]).toMatchObject({
      fn: 'save_expense',
      args: { p_client_id: 'exp-1', p_expected_updated_at: '2026-12-20T10:00:00+00:00', p_expense: { description: 'Dinner v2', amount: 100 } },
    })
    expect((rpcCalls[0].args.p_splits as unknown[]).length).toBe(2)
  })

  it('an itemised receipt\'s header and a details-only edit send no splits', async () => {
    const hook = useUpdateExpense('trip-1') as unknown as MutationConfig<ExpenseEdit>
    await hook.mutationFn({ kind: 'details', expenseId: 'exp-1', draft, receiptUrl: null, expectedUpdatedAt: vars.expectedUpdatedAt })
    await hook.mutationFn({ kind: 'itemizedHeader', expenseId: 'exp-1', draft, receiptUrl: null, includeParticipantIds: false, expectedUpdatedAt: vars.expectedUpdatedAt })
    expect(rpcCalls.map((c) => c.args.p_splits)).toEqual([null, null])
  })

  it('refuses to send an edit without the stamp (it would be read as a repeat of a create)', async () => {
    const hook = useUpdateExpense('trip-1') as unknown as MutationConfig<typeof vars>
    await expect(hook.mutationFn({ ...vars, expectedUpdatedAt: '' })).rejects.toThrow(/Reload the page/)
    expect(rpcCalls).toEqual([])
  })

  it('a stale edit is refused by the database and thrown with its hint', async () => {
    rpcResult = { data: null, error: { message: 'Someone else changed this expense', code: 'P0001', hint: 'stale' } }
    const hook = useUpdateExpense('trip-1') as unknown as MutationConfig<typeof vars>
    await expect(hook.mutationFn(vars)).rejects.toMatchObject({ hint: 'stale' })
  })

  it('an edit that does not touch the exchange rate sends no rate keys, and no key is undefined', async () => {
    const hook = useUpdateExpense('trip-1') as unknown as MutationConfig<ExpenseEdit>
    await hook.mutationFn(vars)
    const sent = rpcCalls[0].args.p_expense as Record<string, unknown>
    expect(Object.keys(sent).filter((k) => k.startsWith('fx_') || k === 'rate_source' || k === 'base_currency_amount')).toEqual([])
    expect(Object.values(sent)).not.toContain(undefined)
  })
})

describe('saveExpense', () => {
  it('does not send undefined keys', async () => {
    await saveExpense({ clientId: 'c', expense: { description: 'x', fx_rate: undefined }, expectedUpdatedAt: 'T0' })
    expect(Object.keys(rpcCalls[0].args.p_expense as object)).toEqual(['description'])
  })

  it('returns the stamp for the next edit', async () => {
    const r = await saveExpense({ clientId: 'c', expense: { trip_id: 't' }, splits: [] })
    expect(r.updated_at).toBe('T1')
  })
})

describe('useDeleteExpense', () => {
  it('asks delete_expense and touches no table', async () => {
    rpcResult = { data: { deleted: true, already: false }, error: null }
    const hook = useDeleteExpense('trip-1') as unknown as MutationConfig<string>
    await expect(hook.mutationFn('exp-1')).resolves.toBeUndefined()
    expect(rpcCalls).toEqual([{ fn: 'delete_expense', args: { p_expense_id: 'exp-1' } }])
    expect(tableCalls).toEqual([])
  })

  it('throws the refusal with its hint', async () => {
    rpcResult = { data: null, error: { message: 'Only the person who paid or an organiser can delete this expense.', code: '42501', hint: 'not_allowed' } }
    const hook = useDeleteExpense('trip-1') as unknown as MutationConfig<string>
    await expect(hook.mutationFn('exp-1')).rejects.toMatchObject({ hint: 'not_allowed' })
  })
})

describe('fetchAll: reads every row, a page at a time', () => {
  const page = (rows: number[]) => async () => ({ data: rows, error: null })
  it('returns a short first page as it is', async () => {
    const f = vi.fn(page([1, 2, 3]))
    expect(await fetchAll(f, 5)).toEqual([1, 2, 3])
    expect(f).toHaveBeenCalledTimes(1)
    expect(f).toHaveBeenCalledWith(0, 4)
  })
  it('keeps going while a page is full, with the next range each time', async () => {
    const f = vi.fn(async (from: number) => ({ data: from === 0 ? [1, 2] : from === 2 ? [3, 4] : [5], error: null }))
    expect(await fetchAll(f, 2)).toEqual([1, 2, 3, 4, 5])
    expect(f.mock.calls).toEqual([[0, 1], [2, 3], [4, 5]])
  })
  it('an exactly-full last page costs one more (empty) request, not a lost row', async () => {
    const f = vi.fn(async (from: number) => ({ data: from === 0 ? [1, 2] : [], error: null }))
    expect(await fetchAll(f, 2)).toEqual([1, 2])
    expect(f).toHaveBeenCalledTimes(2)
  })
  it('throws the database error', async () => {
    await expect(fetchAll(async () => ({ data: null, error: { message: 'boom' } }), 2)).rejects.toEqual({ message: 'boom' })
  })
  it('throws, rather than returning a partial list, when the page is still full after 20 pages', async () => {
    const f = vi.fn(async () => ({ data: [1, 2], error: null }))
    await expect(fetchAll(f, 2)).rejects.toThrow(/more records than can be loaded/)
    expect(f).toHaveBeenCalledTimes(20)
  })
})
