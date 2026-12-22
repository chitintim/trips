/**
 * The plain mutation functions (toggleTodo, claimTodo, suggestOption, createExpenseWithSplits, ...) make exactly
 * the requests the hooks make, because the hooks call them. Each case runs the hook's mutationFn and the plain
 * function against a recording Supabase mock and compares the recorded requests.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@tanstack/react-query', () => ({
  useMutation: (opts: unknown) => opts,
  useQuery: (opts: unknown) => opts,
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock('./makeOptimisticMutation', () => ({ useOptimisticMutation: (opts: unknown) => opts }))
vi.mock('./useTrip', () => ({ useParticipants: vi.fn(), useTrip: vi.fn() }))
// every create carries an id the form made; pinned so the hook's request and the plain function's request can be compared
vi.mock('../submitGuard', async (orig) => ({ ...(await orig<typeof import('../submitGuard')>()), newClientId: () => '00000000-0000-4000-8000-0000000000aa' }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../features/organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../fx/resolveExpenseFxFields', async (orig) => ({
  ...(await orig<typeof import('../fx/resolveExpenseFxFields')>()),
  resolveExpenseFxFields: vi.fn(async () => ({ fx_rate: 0.8, fx_rate_date: '2026-11-01', base_currency_amount: 32, rate_source: 'test' })),
}))

type Call = { path: string; args: unknown[] }
let calls: Call[] = []
let rows: unknown[] = [{ id: 'row-1' }]
let single: unknown = { id: 'row-1', description: 'Dinner' }
let failAt: string | null = null
let rpcError: { message: string; code?: string; hint?: string } | null = null
let rpcData: unknown = null

function chain(table: string) {
  const path = [`from(${table})`]
  const c: Record<string, unknown> = {}
  const record = (name: string) => (...args: unknown[]) => {
    calls.push({ path: `${path.join('.')}.${name}`, args })
    path.push(name)
    return c
  }
  for (const m of ['insert', 'update', 'delete', 'upsert', 'eq', 'is', 'in', 'order']) c[m] = record(m)
  c.select = (...args: unknown[]) => {
    calls.push({ path: `${path.join('.')}.select`, args })
    path.push('select')
    return c
  }
  c.single = () => {
    calls.push({ path: `${path.join('.')}.single`, args: [] })
    return Promise.resolve({ data: single, error: failAt === `${table}.insert` ? { message: 'boom' } : null })
  }
  c.then = (res: (v: unknown) => unknown) => {
    const isInsertFail = failAt === `${table}.${path[1] ?? ''}`
    return Promise.resolve({ data: rows, error: isInsertFail ? { message: 'boom' } : null }).then(res)
  }
  return c
}

vi.mock('../supabase', () => ({
  supabase: {
    from: (t: string) => chain(t),
    rpc: (fn: string, args: unknown) => {
      calls.push({ path: `rpc(${fn})`, args: [args] })
      return Promise.resolve({ data: rpcData, error: rpcError })
    },
  },
}))

import { useToggleActionDone, toggleTodo, useClaimAction, claimTodo, useCreateAction, createTodo } from './useActions'
import { useToggleChecklistItem, toggleChecklistItem, useClaimChecklistItem, claimChecklistItem, useCreateChecklistItem, createChecklistItem } from './useChecklists'
import { useSuggestOption, suggestOption, invalidateAfterSuggestOption } from './useSuggestions'
import { useCreateOption, addOptionToQuestion, answerQuestion, invalidateAfterAnswer } from './usePlanning'
import { useCreateExpense, createExpenseWithSplits, insertExpenseWithSplits, invalidateAfterCreateExpense } from './useExpenses'
import { useAddToPlanSave, createQuestionWithOptions } from '../../features/plan/lib/useAddToPlanSave'
import { emptyQuestion } from '../../features/plan/lib/addFlow'
import { emptyWizardDraft } from '../../features/expenses/editor/wizardState'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const hookFn = (hook: any, ...a: unknown[]) => hook('trip-1', ...a).mutationFn

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-17T12:00:00Z'))
  calls = []
  rows = [{ id: 'row-1' }]
  single = { id: 'row-1', description: 'Dinner' }
  failAt = null
  rpcError = null
  rpcData = null
})

/** Run `viaHook` then `viaFn` and expect the identical recorded requests. */
async function sameRequests(viaHook: () => Promise<unknown>, viaFn: () => Promise<unknown>) {
  calls = []
  await viaHook()
  const hookCalls = calls
  calls = []
  await viaFn()
  expect(calls).toEqual(hookCalls)
  expect(calls.length).toBeGreaterThan(0)
}

afterEach(() => vi.useRealTimers())

describe('to-dos', () => {
  const vars = { actionId: 'a1', isGroupAction: false, userId: 'u1', done: true }
  it('toggleTodo makes the hook\'s requests (individual, group, anyone)', async () => {
    rpcError = { message: 'function claim_todo does not exist', code: 'PGRST202' }
    for (const v of [vars, { ...vars, isGroupAction: true }, { ...vars, isGroupAction: true, done: false }, { ...vars, anyone: true }]) {
      await sameRequests(() => hookFn(useToggleActionDone)(v), () => toggleTodo('trip-1', v))
    }
  })
  it('toggleTodo returns the opposite toggle as an undo descriptor', async () => {
    const { undo } = await toggleTodo('trip-1', vars)
    expect(undo).toMatchObject({ fn: 'toggleTodo', args: ['trip-1', { ...vars, done: false }] })
  })
  it('toggleTodo throws the same plain error when nothing matched', async () => {
    rows = []
    await expect(toggleTodo('trip-1', vars)).rejects.toThrow(/permission to update/)
  })
  it('claimTodo uses the RPC and gives the claim back as undo', async () => {
    await sameRequests(() => hookFn(useClaimAction)({ id: 'a1', userId: 'u1', claim: true }), () => claimTodo({ id: 'a1', userId: 'u1', claim: true }))
    expect(calls[0]).toEqual({ path: 'rpc(claim_todo)', args: [{ p_source: 'action', p_id: 'a1', p_action: 'claim' }] })
    expect((await claimTodo({ id: 'a1', userId: 'u1', claim: true })).undo.args[0].claim).toBe(false)
  })
  it('claimTodo falls back to the direct update and reports a lost claim in words', async () => {
    rpcError = { message: 'x', code: 'PGRST202' }
    await sameRequests(() => hookFn(useClaimAction)({ id: 'a1', userId: 'u1', claim: false }), () => claimTodo({ id: 'a1', userId: 'u1', claim: false }))
    rows = []
    await expect(claimTodo({ id: 'a1', userId: 'u1', claim: true })).rejects.toThrow('Someone else just took this one')
  })
  it('claim_todo rule errors carry the server wording', async () => {
    rpcError = { message: 'Already done', code: 'P0001' }
    await expect(claimTodo({ id: 'a1', userId: 'u1', claim: true })).rejects.toThrow('Already done')
  })
  it('createTodo inserts the same row and returns it', async () => {
    const input = { title: 'Book ferry', created_by: 'u1', assigned_to: null }
    await sameRequests(() => hookFn(useCreateAction)(input), () => createTodo('trip-1', input))
    expect(await createTodo('trip-1', input)).toEqual(single)
    expect(calls.find((c) => c.path.endsWith('.insert'))?.args[0]).toEqual({ trip_id: 'trip-1', ...input, id: '00000000-0000-4000-8000-0000000000aa' })
  })
})

describe('checklist to-dos', () => {
  it('toggleChecklistItem / claimChecklistItem / createChecklistItem match the hooks', async () => {
    rpcError = { message: 'x', code: 'PGRST202' }
    await sameRequests(() => hookFn(useToggleChecklistItem)({ id: 'c1', done: true, doneBy: 'u1' }), () => toggleChecklistItem({ id: 'c1', done: true, doneBy: 'u1' }))
    await sameRequests(() => hookFn(useClaimChecklistItem)({ id: 'c1', userId: 'u1', claim: true }), () => claimChecklistItem({ id: 'c1', userId: 'u1', claim: true }))
    const input = { title: 'Speaker', created_by: 'u1' }
    await sameRequests(() => hookFn(useCreateChecklistItem)(input), () => createChecklistItem('trip-1', input))
    expect((await toggleChecklistItem({ id: 'c1', done: true, doneBy: 'u1' })).undo.args[0]).toEqual({ id: 'c1', done: false, doneBy: 'u1' })
    rows = []
    await expect(toggleChecklistItem({ id: 'c1', done: true, doneBy: 'u1' })).rejects.toThrow("can't tick this one off")
  })
})

describe('suggestions and options', () => {
  it('suggestOption sends the hook\'s RPC for an option and for an idea', async () => {
    await sameRequests(() => hookFn(useSuggestOption)({ sectionId: 's1', title: ' Pizza ', link: ' https://a.b ', note: 'n' }), () => suggestOption('trip-1', { sectionId: 's1', title: ' Pizza ', link: ' https://a.b ', note: 'n' }))
    expect(calls[0].args[0]).toEqual({ p_section_id: 's1', p_title: 'Pizza', p_link: 'https://a.b', p_note: 'n' })
    await sameRequests(() => hookFn(useSuggestOption)({ sectionId: null, idea: true, title: 'Kayak' }), () => suggestOption('trip-1', { sectionId: null, idea: true, title: 'Kayak' }))
    expect(calls[0].args[0]).toEqual({ p_section_id: null, p_title: 'Kayak', p_idea: true, p_trip_id: 'trip-1' })
  })
  it('suggestOption throws the plain messages', async () => {
    rpcError = { message: 'function suggest_option does not exist', code: 'PGRST202' }
    await expect(suggestOption('trip-1', { title: 'x' })).rejects.toThrow('Suggestions are not switched on for this trip yet.')
    rpcError = { message: 'This question is closed', code: 'P0001', hint: 'closed' }
    await expect(suggestOption('trip-1', { sectionId: 's1', title: 'x' })).rejects.toMatchObject({ message: 'This question is closed', hint: 'closed' })
  })
  it('suggestOption invalidates through the helper', () => {
    const qc = { invalidateQueries: vi.fn() }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invalidateAfterSuggestOption(qc as any, 'trip-1')
    expect(qc.invalidateQueries.mock.calls.length).toBeGreaterThanOrEqual(8)
  })
  it('addOptionToQuestion matches useCreateOption', async () => {
    const input = { section_id: 's1', title: 'Hotel A', created_by: 'u1' }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await sameRequests(() => hookFn(useCreateOption)(input), () => addOptionToQuestion(input as any))
  })
  it('createQuestionWithOptions saves the question and its options in ONE call (save_question), with the id the form made', async () => {
    const hook = useAddToPlanSave('trip-1', 'u1') as unknown as { question: { mutationFn: (v: unknown) => Promise<unknown> } }
    const values = { ...emptyQuestion('GBP'), title: 'Where to eat?', optionsText: 'A\nB' }
    rpcData = { id: '00000000-0000-4000-8000-0000000000aa', created: true, replayed: false, option_ids: [] }
    await sameRequests(() => hook.question.mutationFn(values), () => createQuestionWithOptions('trip-1', values))
    expect(calls.map((c) => c.path)).toEqual(['rpc(save_question)'])
    const args = calls[0].args[0] as { p_section: Record<string, unknown>; p_options: Array<Record<string, unknown>>; p_client_id: string }
    expect(args.p_client_id).toBe('00000000-0000-4000-8000-0000000000aa')
    expect(args.p_section).toMatchObject({ trip_id: 'trip-1', title: 'Where to eat?' })
    expect(args.p_options.map((o) => o.title)).toEqual(['A', 'B'])
    expect(args.p_options.every((o) => !('section_id' in o))).toBe(true)
    // all or nothing: a refusal is an error and nothing else is written (there is no second write to undo)
    calls = []
    rpcError = { message: 'Only an organiser can add a question.', code: 'P0001', hint: 'not_organizer' }
    await expect(createQuestionWithOptions('trip-1', values)).rejects.toMatchObject({ hint: 'not_organizer' })
    expect(calls.map((c) => c.path)).toEqual(['rpc(save_question)'])
  })
})

describe('answers', () => {
  const section = {
    id: 's1',
    status: 'open',
    voting_method: 'single',
    options: [
      { id: 'o1', title: 'A', selections: [] },
      { id: 'o2', title: 'B', selections: [] },
    ],
  }
  const gate = { state: 'open' as const, canAnswer: true, reason: null, disabledLabel: null }
  it('answerQuestion writes the plan and returns my previous answer for undo', async () => {
    const votes = [{ id: 'v1', option_id: 'o1', user_id: 'u1', rank: null }]
    const out = await answerQuestion({ section, userId: 'u1', gate, votes, passes: [], action: { type: 'pick', optionId: 'o2' } })
    expect(out.plan.sectionId).toBe('s1')
    expect(out.undo?.previous).toMatchObject({ sectionId: 's1', votes: [{ optionId: 'o1', rank: null }], pass: null })
    expect(calls.some((c) => c.path === 'from(option_votes).upsert')).toBe(true)
  })
  it('answerQuestion refuses a closed question with the plan\'s reason and writes nothing', async () => {
    const closed = { state: 'decided' as const, canAnswer: false, reason: 'This question is decided.', disabledLabel: 'Answers closed' }
    await expect(answerQuestion({ section, userId: 'u1', gate: closed, votes: [], passes: [], action: { type: 'pick', optionId: 'o1' } })).rejects.toThrow('This question is decided.')
    expect(calls).toEqual([])
  })
  it('invalidateAfterAnswer refreshes votes, questions, passes and to-dos', () => {
    const qc = { invalidateQueries: vi.fn() }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invalidateAfterAnswer(qc as any, 'trip-1')
    expect(qc.invalidateQueries).toHaveBeenCalledTimes(4)
  })
})

describe('expenses', () => {
  const draft = {
    ...emptyWizardDraft({ today: '2026-11-17', baseCurrency: 'GBP', currentUserId: 'u1', allParticipantIds: ['u1', 'u2'] }),
    description: ' Dinner ',
    currency: 'EUR',
    paidBy: 'u1',
    splitMode: 'equal' as const,
  }
  const saved = { id: 'exp-1', created: true, replayed: false, updated_at: '2026-11-17T12:00:00+00:00' }
  it('createExpenseWithSplits saves the expense and its splits in ONE save_expense call, with FX fields, like the wizard', async () => {
    rpcData = saved
    const out = await createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP', clientId: 'cid-1' })
    expect(out).toMatchObject({ id: 'exp-1', description: 'Dinner', replayed: false })
    const rpcCalls = calls.filter((c) => c.path.startsWith('rpc('))
    expect(rpcCalls.map((c) => c.path)).toEqual(['rpc(save_expense)'])
    expect(calls.some((c) => c.path.startsWith('from('))).toBe(false) // no direct table write any more
    const args = rpcCalls[0].args[0] as { p_expense: Record<string, unknown>; p_splits: Array<Record<string, unknown>>; p_client_id: string; p_expected_updated_at: unknown }
    expect(args.p_client_id).toBe('cid-1')
    expect(args.p_expected_updated_at).toBeNull()
    expect(args.p_expense).toMatchObject({ trip_id: 'trip-1', description: 'Dinner', amount: 40, currency: 'EUR', paid_by: 'u1', participant_ids: ['u1', 'u2'], fx_rate: 0.8, base_currency_amount: 32, rate_source: 'test' })
    expect(args.p_splits.map((s) => [s.user_id, s.amount, s.split_type, s.base_currency_amount])).toEqual([
      ['u1', 20, 'equal', 16],
      ['u2', 20, 'equal', 16],
    ])
  })
  it('the same clientId sent twice is two identical requests (the database answers the second with replayed)', async () => {
    rpcData = saved
    await createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP', clientId: 'cid-1' })
    await createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP', clientId: 'cid-1' })
    const ids = calls.filter((c) => c.path === 'rpc(save_expense)').map((c) => (c.args[0] as { p_client_id: string }).p_client_id)
    expect(ids).toEqual(['cid-1', 'cid-1'])
  })
  it('without a clientId each save gets its own fresh one', async () => {
    rpcData = saved
    await createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP' })
    await createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP' })
    const ids = calls.filter((c) => c.path === 'rpc(save_expense)').map((c) => (c.args[0] as { p_client_id: string }).p_client_id)
    expect(new Set(ids).size).toBe(2)
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
  })
  it('the hook writes the same requests as insertExpenseWithSplits', async () => {
    rpcData = saved
    const payload = { expense: { description: 'x', amount: 5, currency: 'GBP', paid_by: 'u1' }, splits: [{ user_id: 'u1', amount: 5, split_type: 'equal' as const }], clientId: 'cid-2' }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await sameRequests(() => hookFn(useCreateExpense)(payload), () => insertExpenseWithSplits('trip-1', payload as any))
  })
  it('a refusal from the database is thrown with its hint and nothing is written directly', async () => {
    rpcError = { message: 'The split adds up to 9 but the expense is 10.', code: '22023', hint: 'splits_dont_add_up' }
    const payload = { expense: { description: 'x', amount: 5, currency: 'GBP', paid_by: 'u1' }, splits: [{ user_id: 'u1', amount: 5, split_type: 'equal' as const }] }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await expect(insertExpenseWithSplits('trip-1', payload as any)).rejects.toMatchObject({ message: 'The split adds up to 9 but the expense is 10.', hint: 'splits_dont_add_up' })
    expect(calls.some((c) => c.path.startsWith('from('))).toBe(false)
  })
  it('a foreign-currency expense whose rate cannot be found is not saved', async () => {
    const fxMod = await import('../fx/resolveExpenseFxFields')
    vi.mocked(fxMod.resolveExpenseFxFields).mockResolvedValueOnce({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, lookupFailed: true })
    await expect(createExpenseWithSplits('trip-1', { draft, amountMajor: 40, receiptUrl: null, baseCurrency: 'GBP' })).rejects.toMatchObject({ message: fxMod.FX_LOOKUP_MESSAGE, hint: 'fx_rate_required' })
    expect(calls).toEqual([])
  })
  it('invalidateAfterCreateExpense refreshes the expenses', () => {
    const qc = { invalidateQueries: vi.fn() }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invalidateAfterCreateExpense(qc as any, 'trip-1')
    expect(qc.invalidateQueries).toHaveBeenCalledTimes(1)
  })
})
