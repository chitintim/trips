// AI spend reservations: the helper around ai_budget_reserve / ai_budget_settle. Fake database client, no network, no money.
import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1'
import { AiCallError, codedErrorResponse } from './aiError.ts'
import { AI_ESTIMATE_USD, BudgetRefusedError, BudgetTally, reserveAiBudget, settleAiBudget, withAiBudget, type BudgetRpcClient } from './usage.ts'

type Answer = { data?: unknown; error?: { message?: string; code?: string } | null }
function fake(reserve: Answer, settle: Answer = { data: true }) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
  const client: BudgetRpcClient = {
    rpc: (fn, args) => {
      calls.push({ fn, args })
      const a = fn === 'ai_budget_reserve' ? reserve : settle
      return Promise.resolve({ data: a.data ?? null, error: a.error ?? null })
    },
  }
  return { client, calls }
}
const P = { userId: 'u1', tripId: 't1', feature: 'ingest' as const, estimateUsd: 0.05 }

Deno.test('the estimates are the plan numbers', () => {
  assertEquals(AI_ESTIMATE_USD, { chatTurn: 0.6, receiptImage: 0.15, receiptPdfPage: 0.05, ingest: 0.05, nudge: 0.01, reorganize: 0.4 })
})

Deno.test('reserve: sends the five arguments and returns the reservation id', async () => {
  const f = fake({ data: 'r-1' })
  assertEquals(await reserveAiBudget(f.client, { ...P, organiser: true }), 'r-1')
  assertEquals(f.calls[0], { fn: 'ai_budget_reserve', args: { p_user_id: 'u1', p_trip_id: 't1', p_feature: 'ingest', p_estimate_usd: 0.05, p_organiser: true } })
  const g = fake({ data: 'r-2' })
  await reserveAiBudget(g.client, P)
  assertEquals(g.calls[0].args.p_organiser, null) // the database looks the person up
})

Deno.test('reserve: a refused cap is a BudgetRefusedError; the person or feature cap is 429 rate_limited, the site cap is 503 busy', async () => {
  for (const [msg, reason, code, status] of [['budget_user', 'user', 'rate_limited', 429], ['budget_feature', 'feature', 'rate_limited', 429], ['budget_site', 'site', 'busy', 503]] as const) {
    const e = await assertRejects(() => reserveAiBudget(fake({ error: { message: msg } }).client, P), BudgetRefusedError)
    assertEquals([e.reason, e.code, e.status], [reason, code, status])
  }
})

Deno.test('reserve: ANY other failure refuses the call (fail closed) as a 503 busy, never lets it through', async () => {
  for (const a of [{ error: { message: 'permission denied', code: '42501' } }, { error: { message: 'budget_config' } }, { error: { message: 'budget_bad_request' } }, { data: null }, { data: 7 }, { data: '' }] as Answer[]) {
    const e = await assertRejects(() => reserveAiBudget(fake(a).client, P), AiCallError)
    assertEquals([e.code, e.status, e instanceof BudgetRefusedError], ['busy', 503, false])
  }
  const throwing: BudgetRpcClient = { rpc: () => { throw new Error('network down') } }
  const e = await assertRejects(() => reserveAiBudget(throwing, P), AiCallError)
  assertEquals(e.code, 'busy')
  const rejecting: BudgetRpcClient = { rpc: () => Promise.reject(new Error('network down')) }
  await assertRejects(() => reserveAiBudget(rejecting, P), AiCallError)
})

Deno.test('settle: sends the rounded real numbers and never throws', async () => {
  const f = fake({ data: 'r' })
  await settleAiBudget(f.client, 'r-1', { costUsd: 0.1234567891, inputTokens: 100.4, outputTokens: -3 })
  assertEquals(f.calls[0], { fn: 'ai_budget_settle', args: { p_reservation: 'r-1', p_cost_usd: 0.123457, p_input_tokens: 100, p_output_tokens: 0 } })
  await settleAiBudget(fake({}, { error: { code: 'XX' } }).client, 'r', new BudgetTally())
  await settleAiBudget({ rpc: () => { throw new Error('x') } }, 'r', new BudgetTally())
  await settleAiBudget({ rpc: () => Promise.reject(new Error('x')) }, 'r', new BudgetTally())
})

Deno.test('withAiBudget: reserve, run, settle with the tally; settles even when the work throws; nothing runs when refused', async () => {
  const f = fake({ data: 'r-9' })
  const out = await withAiBudget(f.client, P, (tally) => {
    tally.add({ input_tokens: 1_000_000, output_tokens: 0 }, 'claude-sonnet-5-5') // $2 at the sonnet price
    return Promise.resolve('done')
  })
  assertEquals(out, 'done')
  assertEquals(f.calls.map((c) => c.fn), ['ai_budget_reserve', 'ai_budget_settle'])
  assertEquals(f.calls[1].args, { p_reservation: 'r-9', p_cost_usd: 2, p_input_tokens: 1_000_000, p_output_tokens: 0 })

  const g = fake({ data: 'r-10' })
  await assertRejects(() => withAiBudget(g.client, P, () => Promise.reject(new Error('model blew up'))), Error, 'model blew up')
  assertEquals(g.calls.map((c) => c.fn), ['ai_budget_reserve', 'ai_budget_settle'])

  const h = fake({ error: { message: 'budget_user' } })
  let ran = false
  await assertRejects(() => withAiBudget(h.client, P, () => { ran = true; return Promise.resolve(1) }), BudgetRefusedError)
  assertEquals([ran, h.calls.map((c) => c.fn)], [false, ['ai_budget_reserve']])
})

Deno.test('a refused budget is worded for the screen it happened on', async () => {
  const user = new BudgetRefusedError('user')
  const site = new BudgetRefusedError('site')
  const body = async (e: unknown, f: Parameters<typeof codedErrorResponse>[1]) => { const r = codedErrorResponse(e, f); return { status: r.status, ...(await r.json()) } }
  const receipt = await body(user, 'receipt')
  assertEquals([receipt.status, receipt.code, receipt.error], [429, 'rate_limited', "You've reached your daily scan limit. Try again tomorrow, or enter it yourself."])
  assertEquals((await body(user, 'ingest')).error, "You've reached today's limit for reading links and photos. Try again tomorrow, or add it by hand.")
  assertEquals((await body(user, 'nudge')).error, "You've reached today's limit for drafting messages.")
  assertEquals((await body(user, 'reorganize')).error, "You've reached today's limit for tidying the plan. Try again tomorrow.")
  const s = await body(site, 'ingest')
  assertEquals([s.status, s.code, s.error], [503, 'busy', 'The assistant has reached the shared limit for now. Please try again tomorrow.'])
  assert(!JSON.stringify(s).includes('scan'), 'no receipt wording on the link screen')
})
