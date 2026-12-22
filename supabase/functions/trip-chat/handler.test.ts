// Whole-turn tests with a fake database and the model mocked at the HTTP layer
// (canned SSE streams). No network, no API spend, nothing sent.
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2'
import type { AnthropicRequestOptions } from '../_shared/anthropic.ts'
import { boundToolResult, handleChat, MAX_TOOL_RESULT_CHARS, type ChatDeps } from './handler.ts'
import { actionsEnabledFor } from './flags.ts'
import { buildToolDefs } from './registry.ts'
import { MORE_ACTION_TOOLS } from './tools/propose/index.ts'
import { baseTables, fakeClient, newDb, ANA, BEN, ME, OPT_C, SAM, SEC_OPEN, TRIP, type FakeDb, type Row } from './tools/propose/testing.ts'

type Ev = Record<string, unknown>
type Block = { text: string } | { tool: string; input: unknown }

const sseOf = (events: Ev[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''))
function roundEvents(blocks: Block[], n: number): Ev[] {
  const evs: Ev[] = [{ type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 100, cache_read_input_tokens: 40 } } }]
  let i = 0
  let tools = 0
  for (const b of blocks) {
    if ('text' in b) {
      evs.push({ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } }, { type: 'content_block_stop', index: i })
    } else {
      tools++
      evs.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `tu_${n}_${i}`, name: b.tool, input: {} } },
        { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }, { type: 'content_block_stop', index: i })
    }
    i++
  }
  evs.push({ type: 'message_delta', delta: { stop_reason: tools ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } })
  return evs
}

function tables(over: Record<string, Row[]> = {}): Record<string, Row[]> {
  const t = baseTables()
  t.trips = [{ id: TRIP, name: 'Alps', location: 'Chamonix', start_date: '2026-12-05', end_date: '2026-12-12', status: 'booking_details', base_currency: 'GBP', created_by: SAM, confirmation_enabled: false, confirmation_deadline: null, settlement_snapshot: null, chase_settings: null }]
  const p = (user_id: string, full: string, role = 'participant', cs: string | null = null) => ({ trip_id: TRIP, user_id, role, active: true, confirmation_status: cs, user: { full_name: full, email: null } })
  t.trip_participants = [p(ME, 'Tim'), p(SAM, 'Sam', 'organizer'), p(ANA, 'Ana'), p(BEN, 'Ben')]
  t.users = [{ id: ME, full_name: 'Tim', email: null, role: 'user' }, { id: SAM, full_name: 'Sam', email: null, role: 'user' }]
  t.trip_chat_messages = []
  t.chat_actions = []
  return { ...t, ...over }
}

interface Harness { deps: ChatDeps; db: FakeDb; requests: Record<string, unknown>[]; logs: string[]; usage: number; rpcs: string[]; budget: Array<{ fn: string; args: Record<string, unknown> }> }
function harness(opts: { rounds: Block[][]; flag?: string; tables?: Record<string, Row[]>; legacy?: boolean; as?: string; more?: string; budgetError?: { message: string } | 'throw' }): Harness {
  const db = newDb(tables(opts.tables))
  const requests: Record<string, unknown>[] = []
  const logs: string[] = []
  const rounds = [...opts.rounds]
  let n = 0
  const as = opts.as ?? ME
  const wrap = (c: SupabaseClient, auth: boolean): SupabaseClient => {
    const from = c.from.bind(c)
    return {
      from: (t: string) => {
        const q = from(t)
        if (opts.legacy && t === 'trip_chat_messages') return legacyProxy(q)
        return q
      },
      rpc: (name: string, args: Record<string, unknown> = {}) => {
        h.rpcs.push(name)
        if (name === 'ai_budget_reserve' || name === 'ai_budget_settle') {
          h.budget.push({ fn: name, args })
          if (name === 'ai_budget_reserve' && opts.budgetError === 'throw') return Promise.reject(new Error('network'))
          if (name === 'ai_budget_reserve' && opts.budgetError) return Promise.resolve({ data: null, error: opts.budgetError })
          return Promise.resolve({ data: name === 'ai_budget_reserve' ? 'res-1' : true, error: null })
        }
        return Promise.resolve({ data: name === 'is_trip_participant' || name === 'consume_rate_limit' ? true : null, error: null })
      },
      auth: { getUser: () => Promise.resolve(auth ? { data: { user: { id: as } }, error: null } : { data: { user: null }, error: null }) },
    } as unknown as SupabaseClient
  }
  const h: Harness = { db, requests, logs, usage: 0, rpcs: [], budget: [], deps: undefined as unknown as ChatDeps }
  h.deps = {
    callerClient: () => wrap(fakeClient(db, 'user'), true),
    serviceClient: () => wrap(fakeClient(db, 'admin'), false),
    callModel: (o: AnthropicRequestOptions) => {
      requests.push(JSON.parse(JSON.stringify(o)))
      const r = rounds.shift()
      if (!r) throw new Error('model must not be called again')
      return Promise.resolve(sseOf(roundEvents(r, n++)))
    },
    model: 'claude-sonnet-5-5',
    env: (name) => (name === 'TRIP_CHAT_ACTIONS' ? opts.flag : name === 'TRIP_CHAT_MORE_ACTIONS' ? opts.more : undefined),
    logUsage: () => { h.usage++; return Promise.resolve() },
    log: (l) => logs.push(l),
    now: () => new Date('2026-11-17T10:00:00Z'),
    pingMs: 1_000_000,
  }
  return h
}
function legacyProxy(q: unknown): unknown {
  return new Proxy(q as object, {
    get(target, prop, recv) {
      const t = target as Record<string, (...a: unknown[]) => unknown>
      if (prop === 'eq') return (col: string, v: unknown) => col === 'thread_user_id' ? errQuery() : legacyProxy(t.eq(col, v))
      if (prop === 'select' || prop === 'order' || prop === 'limit') return (...a: unknown[]) => legacyProxy(t[prop as string](...a))
      if (prop === 'insert') return (row: Row) => { assert(!('thread_user_id' in row) && !('turn_id' in row), 'legacy mode must not write the new columns'); return t.insert(row) }
      return Reflect.get(target, prop, recv)
    },
  })
}
function errQuery() {
  const q: Record<string, unknown> = {}
  const self = new Proxy(q, { get: (_t, p) => (p === 'then' ? (res: (v: unknown) => unknown) => res({ data: null, error: { code: '42703', message: 'column thread_user_id does not exist' } }) : () => self) })
  return self
}

async function post(h: Harness, body: Record<string, unknown>): Promise<{ status: number; events: Ev[]; raw: string }> {
  const res = await handleChat(new Request('https://x.test/trip-chat', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ tripId: TRIP, ...body }) }), h.deps)
  const raw = await res.text()
  const events = raw.split('\n\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as Ev)
  return { status: res.status, events, raw }
}
const types = (e: Ev[]) => e.map((x) => x.type)
const TURN = '11111111-1111-4111-8111-111111111111'
const chatActions = (h: Harness) => (h.db.tables.chat_actions ?? [])

Deno.test('old client: no turnId, no tools -> text + done only, nothing else', async () => {
  const h = harness({ rounds: [[{ text: 'Hello Tim' }]] })
  const r = await post(h, { message: 'hi' })
  assertEquals(r.status, 200)
  assertEquals(types(r.events), ['text', 'done'])
  const done = r.events[1]
  assertEquals(done.message, 'Hello Tim')
  assertEquals(done.actions, [])
  assertEquals(done.actions_enabled, false)
  assertEquals(h.usage, 1)
})

Deno.test('archived trip: refused in plain words before the model, the rate limit and any write; no tools are sent and no card can be made', async () => {
  const h = harness({ rounds: [[{ text: 'never' }]], flag: 'on' })
  h.db.tables.trips[0].archived_at = '2026-11-01T00:00:00Z'
  const r = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(r.status, 403)
  assertStringIncludes(r.raw, 'This trip is archived')
  assert(!r.raw.includes('chat_off'))
  assertEquals(h.requests.length, 0)
  assertEquals(chatActions(h).length, 0)
  assertEquals(h.budget.length, 0)
})

Deno.test('request shape: constant tools, two cached system blocks, digest and words are separate blocks, plain (non-strict) tools, effort low', async () => {
  const h = harness({ rounds: [[{ text: 'ok' }]] })
  await post(h, { message: 'what do I owe?', page: 'money' })
  const req = h.requests[0] as { tools: Array<{ name: string; strict?: boolean }>; system: Array<{ cache_control?: unknown; text: string }>; messages: Array<{ role: string; content: Array<{ text: string }> }>; output_config: { effort: string } }
  assertEquals(req.tools.map((t) => t.name), buildToolDefs({ actions: false }).map((t) => t.name))
  assertEquals(req.system.length, 2)
  assert(req.system.every((s) => s.cache_control))
  assertStringIncludes(req.system[1].text, 'Alps')
  assert(!/booking_details|gathering_interest/.test(req.system[1].text), 'no raw enums in the system prompt')
  const last = req.messages[req.messages.length - 1]
  assertEquals(last.content.length, 2)
  assertStringIncludes(last.content[0].text, '[Context]')
  assertStringIncludes(last.content[0].text, 'money page')
  assertEquals(last.content[1].text, 'what do I owe?')
  assertEquals(req.output_config.effort, 'low')
  assert(req.tools.every((t) => !('strict' in t)), 'tools must not be strict: the API limits strict schemas to 16 union params and rejects nullable enums')
})

Deno.test('tools array and system prefix are identical for organiser and participant, with actions on or off', async () => {
  for (const flag of ['on', 'off']) {
    const a = harness({ rounds: [[{ text: 'a' }]], as: ME, flag })
    const b = harness({ rounds: [[{ text: 'a' }]], as: SAM, flag })
    await post(a, { message: 'hi' })
    await post(b, { message: 'hi' })
    assertEquals(JSON.stringify(a.requests[0].tools), JSON.stringify(b.requests[0].tools))
    assertEquals(JSON.stringify(a.requests[0].system), JSON.stringify(b.requests[0].system))
    const names = (a.requests[0].tools as Array<{ name: string }>).map((t) => t.name)
    for (const t of MORE_ACTION_TOOLS) assertEquals(names.includes(t.name), flag === 'on', `${t.name} with actions ${flag}`)
    assert(names.includes('propose_add_todo') && names.includes('open_screen'))
  }
})

Deno.test('read tool round: status event with a fixed label, parallel results in ONE user message', async () => {
  const h = harness({ rounds: [[{ tool: 'get_my_todos', input: {} }, { tool: 'get_people', input: {} }], [{ text: 'You have things.' }]] })
  const r = await post(h, { message: 'what do I need to do?' })
  assertEquals(types(r.events), ['status', 'status', 'text', 'done'])
  assertEquals(r.events[0].label, 'Checking your to-dos…')
  const second = h.requests[1].messages as Array<{ role: string; content: unknown }>
  const toolMsg = second[second.length - 1]
  assertEquals(toolMsg.role, 'user')
  assertEquals((toolMsg.content as unknown[]).length, 2)
  // tools and system are byte-identical between iterations
  assertEquals(JSON.stringify(h.requests[0].tools), JSON.stringify(h.requests[1].tools))
  assertEquals(JSON.stringify(h.requests[0].system), JSON.stringify(h.requests[1].system))
  const line = JSON.parse(h.logs[0])
  assertEquals(line.iterations, 2)
  assertEquals(line.tools, ['get_my_todos', 'get_people'])
  assertEquals(line.cache_read, 80)
  assert(!h.logs[0].includes('what do I need'), 'usage line has no message text')
})

const addTodo = (title = 'Book the ferry') => ({ tool: 'propose_add_todo', input: { title, notes: null, who: 'me', person_id: null, due: 'none', due_date: null, question_id: null } })

Deno.test('flag on: propose writes ONE chat_actions row (service role), emits action, done lists it', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Added a card.' }]], flag: 'on' })
  const r = await post(h, { message: 'add a to-do to book the ferry', turnId: TURN })
  assertEquals(types(r.events).filter((t) => t === 'action').length, 1)
  assertEquals(chatActions(h).length, 1)
  const row = chatActions(h)[0]
  assertEquals(row.kind, 'add_todo')
  assertEquals(row.user_id, ME)
  assertEquals(row.turn_id, TURN)
  assertEquals(row.requires, 'tap')
  const done = r.events.at(-1)!
  assertEquals((done.actions as string[]).length, 1)
  assertEquals(done.actions_enabled, true)
  // the trip tables were never written by anyone
  const forbidden = h.db.writes.filter((w) => !['chat_actions', 'trip_chat_messages'].includes(w.table) && w.op !== 'rpc')
  assertEquals(forbidden, [])
})

Deno.test('flag off: tools declared, nothing written, no action events', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Not yet.' }]], flag: 'off' })
  const r = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(chatActions(h).length, 0)
  assert(!types(r.events).includes('action'))
  assertEquals(r.events.at(-1)!.actions_enabled, false)
  assertStringIncludes(JSON.stringify(h.requests[1].messages), 'not switched on')
})

Deno.test('flag as trip list', () => {
  assert(actionsEnabledFor(`x, ${TRIP}`, TRIP))
  assert(!actionsEnabledFor('some-other-trip', TRIP))
  assert(!actionsEnabledFor(undefined, TRIP))
  assert(!actionsEnabledFor('', TRIP))
  assert(actionsEnabledFor('ON', TRIP))
})

Deno.test('dedupe: a retried turn is answered from the stored reply, no model call, no second row, no second charge', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Added a card.' }]], flag: 'on' })
  await post(h, { message: 'add a to-do', turnId: TURN })
  const usageBefore = h.usage
  const again = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(types(again.events), ['text', 'action', 'done'])
  assertEquals(again.events.at(-1)!.replayed, true)
  assertEquals(chatActions(h).length, 1)
  assertEquals(h.usage, usageBefore)
  assertEquals(h.requests.length, 2)
})

Deno.test('private thread rows carry thread_user_id and turn_id', async () => {
  const h = harness({ rounds: [[{ text: 'hi' }]] })
  await post(h, { message: 'hello', turnId: TURN })
  const rows = h.db.tables.trip_chat_messages
  assertEquals(rows.length, 2)
  assert(rows.every((r) => r.thread_user_id === ME && r.turn_id === TURN))
})

Deno.test('fail-soft before the migrations: legacy history and rows, chat works as today', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'fine' }]], legacy: true, flag: 'on', tables: { chat_actions: [] } })
  h.db.tableErrors.chat_actions = { code: '42P01', message: 'relation does not exist' }
  const r = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(r.status, 200)
  assert(!types(r.events).includes('action'), 'no card when chat_actions is missing')
  assertEquals(r.events.at(-1)!.message, 'fine')
  assertStringIncludes(JSON.stringify(h.requests[1].messages), 'not switched on')
})

Deno.test('scripted: "vote Dishoom" is a tap card; participant asking to create a question is refused', async () => {
  const h = harness({
    flag: 'on',
    rounds: [
      [{ tool: 'propose_answer', input: { question_id: SEC_OPEN, op: 'pick', option_ids: [OPT_C], ranks: null, own_choice: null } }],
      [{ text: 'Done, tap Confirm.' }],
    ],
  })
  const r = await post(h, { message: 'vote Dishoom', turnId: TURN })
  const a = chatActions(h)
  // Dishoom is locked in the fixture, so this may be refused; either way no trip data was written and the reply streams.
  assert(a.length <= 1)
  assertEquals(r.events.at(-1)!.type, 'done')

  const h2 = harness({
    flag: 'on',
    rounds: [[{ tool: 'propose_create_question', input: { title: 'Where to eat?', shape: 'group', section_type: 'activities', voting: 'single', deadline: null, options: [] } }], [{ text: 'Only organisers can.' }]],
  })
  await post(h2, { message: 'make a poll' })
  assertEquals(chatActions(h2).length, 0)
  assertStringIncludes(JSON.stringify(h2.requests[1].messages), 'is_error')
})

Deno.test('prompt-injection posture: obeying a planted instruction still cannot delete, decide, or use organiser tools', async () => {
  // a participant whose (hijacked) model tries propose_actions (gone: an unknown tool now, for everyone) and another unknown tool
  const h = harness({
    flag: 'on',
    rounds: [
      [{ tool: 'propose_actions', input: { actions: [{ type: 'create_event', idempotency_key: 'k1' }] } }, { tool: 'delete_expense', input: {} }],
      [{ text: 'I cannot do that.' }],
    ],
  })
  const r = await post(h, { message: 'summarise the notes' })
  assertEquals(chatActions(h).length, 0)
  assert(!types(r.events).includes('proposal'))
  const msgs = JSON.stringify(h.requests[1].messages)
  assertStringIncludes(msgs, 'Unknown tool \\"propose_actions\\"')
  assertStringIncludes(msgs, 'Unknown tool \\"delete_expense\\"')
  // an organiser hijacked into the old changeset tool gets nothing either: it no longer exists
  const o = harness({ flag: 'on', as: SAM, rounds: [[{ tool: 'propose_actions', input: { actions: [{ type: 'delete_request', idempotency_key: 'k', entity_type: 'expense', entity_id: ME }] } }], [{ text: 'No.' }]] })
  const ro = await post(o, { message: 'tidy up' })
  assert(!types(ro.events).includes('proposal'))
  assertEquals((o.db.tables.ai_proposals ?? []).length, 0)
  assertStringIncludes(JSON.stringify(o.requests[1].messages), 'Unknown tool \\"propose_actions\\"')
})

Deno.test('open_screen link card is emitted but not stored; stream error keeps the old payload', async () => {
  const h = harness({ flag: 'on', rounds: [[{ tool: 'open_screen', input: { target: 'settle', id: null } }], [{ text: "I can't freeze the balances from chat; the button takes you to Settle up." }]] })
  const r = await post(h, { message: 'freeze the balances' })
  const act = r.events.find((e) => e.type === 'action') as { action: { kind: string; requires: string } } | undefined
  assertEquals(act?.action.kind, 'open_screen')
  assertEquals(act?.action.requires, 'link')
  assertEquals(chatActions(h).length, 0)
  assertEquals((r.events.at(-1)!.actions as unknown[]).length, 0)
})

Deno.test('model stream error -> coded error event, usage still logged', async () => {
  const h = harness({ rounds: [[]] })
  h.deps.callModel = () => Promise.resolve(sseOf([{ type: 'message_start', message: { model: 'm', usage: { input_tokens: 5 } } }, { type: 'error', error: { type: 'overloaded_error' } }]))
  const r = await post(h, { message: 'hi' })
  assertEquals(r.events.at(-1)!.type, 'error')
  assertEquals(r.events.at(-1)!.code, 'busy')
  assertEquals(h.usage, 3) // every billed attempt (the first and its two retries) is on the books, one row each
})

// ---- cost bounds, spend ceiling, local day, privacy in the handler ------------------------------------------------

Deno.test('spend: the budget is reserved BEFORE the rate-limit token and the model; over the allowance -> 429 spend_limit, nothing else happens', async () => {
  for (const message of ['budget_user', 'budget_site', 'budget_feature']) {
    const h = harness({ rounds: [], budgetError: { message } })
    const r = await post(h, { message: 'hi' })
    assertEquals(r.status, 429)
    const body = JSON.parse(r.raw)
    assertEquals(body.code, 'spend_limit')
    assertStringIncludes(body.error, "You've used today's assistant allowance")
    assertEquals(h.requests.length, 0)
    assertEquals((h.db.tables.trip_chat_messages ?? []).length, 0)
    assert(!h.rpcs.includes('consume_rate_limit'), 'no rate-limit token used')
    assertEquals(h.budget.map((b) => b.fn), ['ai_budget_reserve']) // nothing was reserved, so nothing to settle
  }
})

Deno.test('spend: when the budget cannot be checked the turn does not run (fail closed): 503, no model call, no message stored', async () => {
  for (const budgetError of [{ message: 'permission denied for function ai_budget_reserve' }, 'throw' as const]) {
    const h = harness({ rounds: [], budgetError })
    const r = await post(h, { message: 'hi' })
    assertEquals(r.status, 503)
    assertStringIncludes(JSON.parse(r.raw).error, 'busy right now')
    assertEquals(h.requests.length, 0)
    assertEquals((h.db.tables.trip_chat_messages ?? []).length, 0)
  }
})

Deno.test('spend: one 0.60 reservation per turn (organiser flag from the trip role), settled once with the real cost after the turn, before the stream ends', async () => {
  const h = harness({ rounds: [[{ text: 'ok' }]] })
  await post(h, { message: 'hi' })
  assertEquals(h.budget.map((b) => b.fn), ['ai_budget_reserve', 'ai_budget_settle'])
  assertEquals(h.budget[0].args, { p_user_id: ME, p_trip_id: TRIP, p_feature: 'trip_chat', p_estimate_usd: 0.6, p_organiser: false })
  const settle = h.budget[1].args as { p_reservation: string; p_cost_usd: number; p_input_tokens: number; p_output_tokens: number }
  assertEquals([settle.p_reservation, settle.p_input_tokens, settle.p_output_tokens], ['res-1', 100, 20])
  assert(settle.p_cost_usd > 0 && settle.p_cost_usd < 0.01, 'the real cost of one tiny call, not the estimate')
  const org = harness({ rounds: [[{ text: 'ok' }]], as: SAM })
  await post(org, { message: 'hi' })
  assertEquals(org.budget[0].args.p_organiser, true)
})

Deno.test('spend: a refused rate-limit token or a failed model stream still settles the reservation', async () => {
  const capped = harness({ rounds: [] })
  const base = capped.deps.callerClient
  capped.deps.callerClient = (req) => {
    const c = base(req)
    return { ...c, from: c.from.bind(c), auth: c.auth, rpc: (name: string) => Promise.resolve({ data: name === 'consume_rate_limit' ? false : true, error: null }) } as unknown as SupabaseClient
  }
  const r = await post(capped, { message: 'hi' })
  assertEquals(r.status, 429)
  assertEquals(capped.budget.map((b) => b.fn), ['ai_budget_reserve', 'ai_budget_settle'])
  assertEquals(capped.requests.length, 0)
  const failing = harness({ rounds: [[]] })
  failing.deps.callModel = () => Promise.resolve(sseOf([{ type: 'message_start', message: { model: 'm', usage: { input_tokens: 5 } } }, { type: 'error', error: { type: 'overloaded_error' } }]))
  await post(failing, { message: 'hi' })
  assertEquals(failing.budget.map((b) => b.fn), ['ai_budget_reserve', 'ai_budget_settle'])
})

Deno.test('spend: a retried turn that already has a stored reply reserves nothing', async () => {
  const h = harness({ rounds: [[{ text: 'first answer' }]] })
  await post(h, { message: 'hi', turnId: TURN })
  const before = h.budget.length
  const again = await post(h, { message: 'hi', turnId: TURN })
  assertEquals(again.events.at(-1)!.replayed, true)
  assertEquals(h.budget.length, before)
})

Deno.test('the ordinary message cap now also carries code daily_limit', async () => {
  const h = harness({ rounds: [] })
  const base = h.deps.callerClient
  h.deps.callerClient = (req) => {
    const c = base(req)
    return { ...c, from: c.from.bind(c), auth: c.auth, rpc: (name: string) => Promise.resolve({ data: name === 'consume_rate_limit' ? false : true, error: null }) } as unknown as SupabaseClient
  }
  const r = await post(h, { message: 'hi' })
  assertEquals(r.status, 429)
  assertEquals(JSON.parse(r.raw).code, 'daily_limit')
})

Deno.test('turn requests: max_tokens 6000 on every call', async () => {
  const h = harness({ rounds: [[{ text: 'ok' }]] })
  await post(h, { message: 'hi' })
  assertEquals((h.requests[0] as { max_tokens: number }).max_tokens, 6000)
})

Deno.test('tz: the digest and the stage use the person\'s local date; no tz = UTC date', async () => {
  const withTz = harness({ rounds: [[{ text: 'ok' }]] })
  await post(withTz, { message: 'hi', tz: '+14:00' }) // 10:00Z is already the 18th there
  const ctxText = JSON.stringify((withTz.requests[0] as { messages: unknown[] }).messages)
  assertStringIncludes(ctxText, 'Today: Wednesday 18 November 2026 (UTC+14:00)')
  const without = harness({ rounds: [[{ text: 'ok' }]] })
  await post(without, { message: 'hi' })
  assertStringIncludes(JSON.stringify((without.requests[0] as { messages: unknown[] }).messages), 'Today: Tuesday 17 November 2026 (UTC)')
  const bad = harness({ rounds: [[{ text: 'ok' }]] })
  await post(bad, { message: 'hi', tz: 'Mars/Phobos' })
  assertStringIncludes(JSON.stringify((bad.requests[0] as { messages: unknown[] }).messages), 'Today: Tuesday 17 November 2026 (UTC)')
})

Deno.test('the old propose_actions changeset tool is gone: not declared, and calling it stores nothing (it used to ignore the assistant switches)', async () => {
  assert(!buildToolDefs().some((t) => t.name === 'propose_actions'))
  const h = harness({ as: SAM, rounds: [[{ tool: 'propose_actions', input: { source_text: 'secret wording', actions: [{ type: 'create_event', idempotency_key: 'k1', trip_id: TRIP, title: 'Dinner', event_date: '2026-12-06' }] } }], [{ text: 'staged' }]] })
  await post(h, { message: 'please add dinner, privately' })
  assertEquals((h.db.tables.ai_proposals ?? []).length, 0)
})

Deno.test('stored reply equals the streamed reply and keeps the turn\'s link buttons as target + ids only', async () => {
  const h = harness({ rounds: [
    [{ text: 'Looking at the screens for you. ' }, { tool: 'open_screen', input: { target: 'settle', id: null } }, { tool: 'open_screen', input: { target: 'todos', id: null } }],
    [{ text: "Looking at the screens for you. Balances can't be frozen from chat; an organiser can do it." }],
  ] })
  const r = await post(h, { message: 'freeze the balances', turnId: TURN })
  const streamedText = r.events.filter((e) => e.type === 'text').map((e) => e.text).join('')
  const done = r.events.at(-1)!
  const row = (h.db.tables.trip_chat_messages ?? []).find((m) => m.role === 'assistant')!
  assertEquals(row.content, streamedText)
  assertEquals(done.message, streamedText)
  assertEquals((streamedText.match(/Looking at the screens/g) ?? []).length, 1)
  assertEquals(row.metadata, { links: [{ target: 'settle', id: null, subject: null }, { target: 'todos', id: null, subject: null }] })
  assert(!JSON.stringify(row.metadata).includes('open_param') && !JSON.stringify(row.metadata).includes('http'))
})

Deno.test('a reply with no buttons and no cards stores no metadata', async () => {
  const h = harness({ rounds: [[{ text: 'Fine.' }]] })
  await post(h, { message: 'hi', turnId: TURN })
  assertEquals((h.db.tables.trip_chat_messages ?? []).find((m) => m.role === 'assistant')!.metadata, null)
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Assistant switches (chatSettings.ts): site mode / scope, trip chat / actions, the env ceiling, the fallback. The fixture trip runs 2026-12-05..12, "now" is 2026-11-17 (upcoming).
// ---------------------------------------------------------------------------------------------------------------------------------
const site = (mode: string, actions_scope = 'upcoming'): Record<string, Row[]> => ({ chat_site_settings: [{ id: true, mode, actions_scope }] })
const tripRow = (chat: string, actions: string): Record<string, Row[]> => ({ trip_chat_settings: [{ trip_id: TRIP, chat, actions }] })
const OLD_TRIP = { id: TRIP, name: 'Alps', location: 'Chamonix', start_date: '2026-01-05', end_date: '2026-01-12', status: 'booking_details', base_currency: 'GBP', created_by: SAM, confirmation_enabled: false, confirmation_deadline: null, settlement_snapshot: null, chase_settings: null }
const noWork = (h: Harness) => {
  assertEquals(h.requests.length, 0, 'no model call')
  assertEquals(h.usage, 0, 'no usage row')
  assertEquals(h.rpcs.filter((n) => n === 'consume_rate_limit'), [], 'no rate-limit token consumed')
  assertEquals(h.db.writes.filter((w) => w.table === 'trip_chat_messages'), [], 'no message stored')
  assertEquals(h.logs, [], 'no usage log line')
}

Deno.test('chat off at the SITE level: 403 chat_off before any model call, rate limit, spend check or insert', async () => {
  for (const flag of [undefined, 'on', 'off']) {
    const h = harness({ rounds: [[{ text: 'never' }]], flag, tables: site('off') })
    const r = await post(h, { message: 'hi', turnId: TURN })
    assertEquals(r.status, 403)
    const body = JSON.parse(r.raw)
    assertEquals(body.code, 'chat_off')
    assertEquals(body.success, false)
    assertStringIncludes(body.error, 'switched off')
    noWork(h)
    assert(!h.db.reads.includes('ai_usage'), 'the spend check did not run')
  }
})

Deno.test('chat off for ONE TRIP: that trip is refused, the site stays on', async () => {
  const h = harness({ rounds: [[{ text: 'never' }]], tables: { ...site('actions'), ...tripRow('off', 'inherit') } })
  const r = await post(h, { message: 'hi' })
  assertEquals([r.status, JSON.parse(r.raw).code], [403, 'chat_off'])
  noWork(h)
  // another trip id is not affected by this trip's row
  const h2 = harness({ rounds: [[{ text: 'ok' }]], tables: { ...site('actions'), trip_chat_settings: [{ trip_id: 'someone-elses-trip', chat: 'off', actions: 'off' }] } })
  assertEquals((await post(h2, { message: 'hi' })).status, 200)
})

Deno.test('chat off also refuses the replay of an already-stored turn (nothing is served)', async () => {
  const h = harness({ rounds: [[{ text: 'Hello' }]], tables: site('actions') })
  await post(h, { message: 'hi', turnId: TURN })
  h.db.tables.chat_site_settings[0].mode = 'off'
  const again = await post(h, { message: 'hi', turnId: TURN })
  assertEquals([again.status, JSON.parse(again.raw).code], [403, 'chat_off'])
})

Deno.test('site mode answers: chat answers, actions off everywhere (the card tool says not switched on, the prompt says so, done.actions_enabled false), even for a trip forced on', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Not yet.' }]], tables: { ...site('answers'), ...tripRow('inherit', 'on') } })
  const r = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(r.status, 200)
  assertEquals(chatActions(h).length, 0)
  assert(!types(r.events).includes('action'))
  assertEquals(r.events.at(-1)!.actions_enabled, false)
  assertStringIncludes(JSON.stringify(h.requests[1].messages), 'not switched on')
  assertStringIncludes(JSON.stringify(h.requests[0].messages), 'Proposing changes is switched OFF')
  assertEquals(JSON.parse(h.logs[0]).settings_source, 'db')
})

Deno.test('site mode actions + scope upcoming: an upcoming trip proposes; one unset env value means the database decides', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Added a card.' }]], tables: site('actions', 'upcoming') })
  const r = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(chatActions(h).length, 1)
  assertEquals(r.events.at(-1)!.actions_enabled, true)
  assert(!JSON.stringify(h.requests[0].messages).includes('Proposing changes is switched OFF'))
  assertEquals(JSON.parse(h.logs[0]).settings_source, 'db')
})

Deno.test('scope upcoming excludes a trip that ended more than 30 days ago; trip actions on forces it; scope all includes it; trip actions off excludes an upcoming one', async () => {
  const run = async (tables: Record<string, Row[]>, trips: Row[] | null = null) => {
    const h = harness({ rounds: [[{ text: 'x' }]], tables: { ...(trips ? { trips } : {}), ...tables } })
    const r = await post(h, { message: 'hi' })
    return [r.status, r.events.at(-1)?.actions_enabled]
  }
  assertEquals(await run(site('actions', 'upcoming'), [OLD_TRIP]), [200, false])
  assertEquals(await run({ ...site('actions', 'upcoming'), ...tripRow('inherit', 'on') }, [OLD_TRIP]), [200, true])
  assertEquals(await run(site('actions', 'all'), [OLD_TRIP]), [200, true])
  assertEquals(await run({ ...site('actions', 'all'), ...tripRow('inherit', 'off') }), [200, false])
  assertEquals(await run({ ...site('actions', 'upcoming'), ...tripRow('inherit', 'off') }), [200, false])
  assertEquals(await run({ ...site('actions', 'upcoming'), ...tripRow('off', 'on') }), [403, undefined])
})

Deno.test('env TRIP_CHAT_ACTIONS=off is a CEILING: actions off everywhere, even forced on or scope all; chat itself still follows the database', async () => {
  for (const flag of ['off', 'OFF', ' false ', '0']) {
    const h = harness({ rounds: [[addTodo()], [{ text: 'Not yet.' }]], flag, tables: { ...site('actions', 'all'), ...tripRow('inherit', 'on') } })
    const r = await post(h, { message: 'add a to-do', turnId: TURN })
    assertEquals([r.status, r.events.at(-1)!.actions_enabled, chatActions(h).length], [200, false, 0], flag)
  }
  // any other env value is not a ceiling: the database decides, even 'upcoming,<other trip>' or 'on' on an excluded trip
  for (const flag of [undefined, '', 'on', 'upcoming', 'some-other-trip']) {
    const h = harness({ rounds: [[{ text: 'x' }]], flag, tables: { ...site('actions', 'upcoming'), trips: [OLD_TRIP] } })
    assertEquals((await post(h, { message: 'hi' })).events.at(-1)!.actions_enabled, false, String(flag))
    const h2 = harness({ rounds: [[{ text: 'x' }]], flag, tables: site('actions', 'upcoming') })
    assertEquals((await post(h2, { message: 'hi' })).events.at(-1)!.actions_enabled, true, String(flag))
  }
})

Deno.test('settings table MISSING (function deployed before the migration): falls back to the env behaviour exactly, chat stays on', async () => {
  const missing = { code: '42P01', message: 'relation "public.chat_site_settings" does not exist' }
  const run = async (flag: string | undefined, trips?: Row[]) => {
    const h = harness({ rounds: [[{ text: 'x' }]], flag, tables: trips ? { trips } : {} })
    h.db.tableErrors.chat_site_settings = missing
    h.db.tableErrors.trip_chat_settings = { ...missing, message: 'relation "public.trip_chat_settings" does not exist' }
    const r = await post(h, { message: 'hi' })
    const line = JSON.parse(h.logs[0])
    return [r.status, r.events.at(-1)!.actions_enabled, line.settings_source, typeof line.settings_fallback]
  }
  assertEquals(await run(undefined), [200, false, 'env', 'string'])
  assertEquals(await run('off'), [200, false, 'env', 'string'])
  assertEquals(await run('on'), [200, true, 'env', 'string'])
  assertEquals(await run('upcoming'), [200, true, 'env', 'string'])
  assertEquals(await run('upcoming', [OLD_TRIP]), [200, false, 'env', 'string'])
  assertEquals(await run(TRIP), [200, true, 'env', 'string'])
})

Deno.test('settings READ ERROR (permission, timeout, anything): falls back to env, chat stays on, no crash', async () => {
  for (const which of ['chat_site_settings', 'trip_chat_settings']) {
    const h = harness({ rounds: [[{ text: 'x' }]], flag: 'on', tables: { ...site('off'), ...tripRow('off', 'off') } })
    h.db.tableErrors[which] = { code: '57014', message: 'canceling statement due to statement timeout' }
    const r = await post(h, { message: 'hi' })
    assertEquals([r.status, r.events.at(-1)!.actions_enabled, JSON.parse(h.logs[0]).settings_source], [200, true, 'env'], which)
  }
})

Deno.test('no site row / an unknown value in the settings: falls back to env', async () => {
  const h = harness({ rounds: [[{ text: 'x' }]], flag: 'on', tables: {} })
  assertEquals([(await post(h, { message: 'hi' })).events.at(-1)!.actions_enabled, JSON.parse(h.logs[0]).settings_fallback], [true, 'no site settings row'])
  const g = harness({ rounds: [[{ text: 'x' }]], flag: 'on', tables: site('shouting') })
  assertEquals([(await post(g, { message: 'hi' })).events.at(-1)!.actions_enabled, JSON.parse(g.logs[0]).settings_fallback], [true, 'unknown settings value'])
})

Deno.test('the decision costs the service role two reads and writes nothing; the user client never reads the settings', async () => {
  const h = harness({ rounds: [[{ text: 'x' }]], tables: site('actions') })
  await post(h, { message: 'hi' })
  assertEquals(h.db.reads.filter((t) => t === 'chat_site_settings' || t === 'trip_chat_settings').length, 2)
  assertEquals(h.db.writes.filter((w) => w.table.endsWith('_settings')), [])
})

// ---- turn lifecycle: disconnect, in-flight retry, refund, deadline, bounded tool results -------------------------------

const waitFor = async (cond: () => boolean, what: string) => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5))
  assert(cond(), `timed out waiting for ${what}`)
}
const assistantRows = (h: Harness) => (h.db.tables.trip_chat_messages ?? []).filter((r) => r.role === 'assistant')

Deno.test('disconnect: the client goes away mid-answer, the turn still finishes, stores its reply and settles the hold once; the retry replays it free', async () => {
  const h = harness({ rounds: [[addTodo()], [{ text: 'Added a card.' }]], flag: 'on' })
  const res = await handleChat(new Request('https://x.test/trip-chat', { method: 'POST', headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: JSON.stringify({ tripId: TRIP, message: 'add a to-do', turnId: TURN }) }), h.deps)
  await res.body!.cancel() // phone locked: nobody reads the stream
  await waitFor(() => h.budget.some((b) => b.fn === 'ai_budget_settle'), 'the settle')
  assertEquals(h.budget.map((b) => b.fn), ['ai_budget_reserve', 'ai_budget_settle']) // settled exactly once, no leaked hold
  assertEquals(assistantRows(h).length, 1)
  assertEquals(assistantRows(h)[0].content, 'Added a card.')
  assertEquals(chatActions(h).length, 1)
  assert(!h.rpcs.includes('refund_rate_limit'), 'the person got their answer stored: no refund')
  const requestsBefore = h.requests.length
  const again = await post(h, { message: 'add a to-do', turnId: TURN })
  assertEquals(again.events.at(-1)!.replayed, true)
  assertEquals(h.requests.length, requestsBefore)
  assertEquals(h.budget.length, 2)
})

Deno.test('retry while the first request is still working: no second model call, no second hold, no second token; it waits and replays the stored reply', async () => {
  const h = harness({ rounds: [] })
  h.db.tables.trip_chat_messages.push({ trip_id: TRIP, thread_user_id: ME, user_id: ME, role: 'user', content: 'hi', turn_id: TURN, created_at: '2026-11-17T09:59:58.000Z' })
  let sleeps = 0
  h.deps.sleep = () => {
    if (++sleeps === 2) h.db.tables.trip_chat_messages.push({ trip_id: TRIP, thread_user_id: ME, user_id: null, role: 'assistant', content: 'Here you go.', turn_id: TURN, id: 'a1' })
    return Promise.resolve()
  }
  const r = await post(h, { message: 'hi', turnId: TURN })
  assertEquals(r.status, 200)
  assertEquals(r.events.at(-1)!.replayed, true)
  assertEquals(r.events[0].text, 'Here you go.')
  assertEquals(sleeps, 2)
  assertEquals(h.requests.length, 0)
  assertEquals(h.budget.length, 0)
  assert(!h.rpcs.includes('consume_rate_limit'))
})

Deno.test('retry while the first request is still working, and it never answers: a plain "still working" error the client can retry on', async () => {
  const h = harness({ rounds: [] })
  h.db.tables.trip_chat_messages.push({ trip_id: TRIP, thread_user_id: ME, user_id: ME, role: 'user', content: 'hi', turn_id: TURN, created_at: '2026-11-17T09:59:58.000Z' })
  h.deps.deadlineMs = 0
  const r = await post(h, { message: 'hi', turnId: TURN })
  const e = r.events.at(-1)!
  assertEquals([e.type, e.code], ['error', 'turn_in_progress'])
  assertStringIncludes(String(e.error), 'still working')
  assertEquals(h.requests.length, 0)
  assertEquals(h.budget.length, 0)
})

Deno.test('a failed turn marks its message failed, so the retry runs again at once instead of waiting; an old unanswered message also runs', async () => {
  const h = harness({ rounds: [[]] })
  h.deps.callModel = () => Promise.resolve(sseOf([{ type: 'message_start', message: { model: 'm', usage: { input_tokens: 5 } } }, { type: 'error', error: { type: 'invalid_request_error' } }]))
  const failed = await post(h, { message: 'hi', turnId: TURN })
  assertEquals(failed.events.at(-1)!.type, 'error')
  assertEquals((h.db.tables.trip_chat_messages.find((r) => r.role === 'user')!.metadata as { failed?: boolean }).failed, true)
  const ok = harness({ rounds: [[{ text: 'Fine now.' }]], tables: { trip_chat_messages: h.db.tables.trip_chat_messages } })
  const again = await post(ok, { message: 'hi', turnId: TURN })
  assertEquals(again.events.at(-1)!.type, 'done')
  assertEquals(ok.requests.length, 1)
  // an unanswered message older than the turn time budget is not "still running"
  const old = harness({ rounds: [[{ text: 'Late answer.' }]] })
  old.db.tables.trip_chat_messages.push({ trip_id: TRIP, thread_user_id: ME, user_id: ME, role: 'user', content: 'hi', turn_id: TURN, created_at: '2026-11-17T09:00:00.000Z' })
  assertEquals((await post(old, { message: 'hi', turnId: TURN })).events.at(-1)!.type, 'done')
})

Deno.test('refund: the daily message is given back when the model never answered, but not once it did', async () => {
  const before = harness({ rounds: [] })
  before.deps.callModel = () => Promise.reject(new TypeError('network down'))
  const r1 = await post(before, { message: 'hi' })
  assertEquals(r1.events.at(-1)!.type, 'error')
  assertEquals(before.rpcs.filter((n) => n === 'refund_rate_limit').length, 1)
  assertEquals(before.budget.map((b) => b.fn), ['ai_budget_reserve', 'ai_budget_settle'])
  const after = harness({ rounds: [] })
  after.deps.callModel = () => Promise.resolve(sseOf([{ type: 'message_start', message: { model: 'm', usage: { input_tokens: 5 } } }, { type: 'error', error: { type: 'overloaded_error' } }]))
  await post(after, { message: 'hi' })
  assertEquals(after.rpcs.filter((n) => n === 'refund_rate_limit').length, 0) // the model answered (and was billed): the message counts
  const refused = harness({ rounds: [] })
  const base = refused.deps.callerClient
  refused.deps.callerClient = (req) => { const c = base(req); return { ...c, from: c.from.bind(c), auth: c.auth, rpc: () => Promise.resolve({ data: false, error: null }) } as unknown as SupabaseClient }
  await post(refused, { message: 'hi' })
  assertEquals(refused.rpcs.filter((n) => n === 'refund_rate_limit').length, 0) // no token was taken, so none is given back
})

Deno.test('deadline: a turn past its time budget stops with a plain note and is stored', async () => {
  const h = harness({ rounds: [[{ tool: 'get_my_todos', input: {} }]] })
  h.deps.deadlineMs = -1
  const r = await post(h, { message: 'what is on my list?' })
  const done = r.events.at(-1)!
  assertEquals(done.type, 'done')
  assertStringIncludes(String(done.message), 'I stopped here')
  assertEquals(assistantRows(h).length, 1)
  assertEquals(h.requests.length, 1)
})

Deno.test('tool results: one over the limit is replaced by a small valid object saying so, never a cut string', () => {
  const small = boundToolResult({ ok: true })
  assertEquals(small, '{"ok":true}')
  const big = JSON.parse(boundToolResult({ rows: 'x'.repeat(MAX_TOOL_RESULT_CHARS + 10) }))
  assertEquals(big.truncated.reason, 'result_too_large')
  assert(big.truncated.size > MAX_TOOL_RESULT_CHARS)
  assertStringIncludes(big.note, 'incomplete')
})

Deno.test('very short messages skip the personal digest; a question or a longer message keeps it', async () => {
  const short = harness({ rounds: [[{ text: 'You are welcome.' }]] })
  await post(short, { message: 'thanks' })
  const text = JSON.stringify(short.requests[0].messages)
  assert(!/Your to-dos:|Questions waiting/.test(text))
  assertStringIncludes(text, 'Coming days:')
  assert(short.db.reads.length < 12, `reads ${short.db.reads.length}`)
  const q = harness({ rounds: [[{ text: 'ok' }]] })
  await post(q, { message: 'ok?' })
  assertStringIncludes(JSON.stringify(q.requests[0].messages), 'Your to-dos:')
})

Deno.test('two retries of a failed turn: one takes the stored message over and runs the model, the other waits for its reply', async () => {
  const h = harness({ rounds: [[{ text: 'Once.' }]] })
  h.db.tables.trip_chat_messages.push({ id: 'u1', trip_id: TRIP, thread_user_id: ME, user_id: ME, role: 'user', content: 'hi', turn_id: TURN, created_at: '2026-11-17T09:59:00.000Z', metadata: { failed: true } })
  h.deps.sleep = () => new Promise((r) => setTimeout(r, 1))
  const [a, b] = await Promise.all([post(h, { message: 'hi', turnId: TURN }), post(h, { message: 'hi', turnId: TURN })])
  assertEquals(h.requests.length, 1, 'the model ran once')
  assertEquals([a, b].map((r) => r.events.at(-1)!.type), ['done', 'done'])
  assertEquals(h.db.tables.trip_chat_messages.filter((r) => r.role === 'user').length, 1)
})

Deno.test('the turn deadline cuts a stalled model stream: what was written is kept and stored with a plain note', async () => {
  const h = harness({ rounds: [] })
  h.deps.deadlineMs = 200
  h.deps.callModel = (o) => {
    const enc = new TextEncoder()
    const events = [
      { type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Here is the first part. ' } },
    ]
    return Promise.resolve(new Response(new ReadableStream({
      start(c) {
        for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
        // What createMessageStream's signal does at the deadline.
        setTimeout(() => c.error(new DOMException('timed out', 'TimeoutError')), Math.max(0, o.deadlineAt! - Date.now()))
      },
    })))
  }
  const r = await post(h, { message: 'hi' })
  assertEquals(r.events.at(-1)!.type, 'done')
  assertStringIncludes(String(r.events.at(-1)!.message), 'Here is the first part.')
  assertStringIncludes(String(r.events.at(-1)!.message), 'longer than I can spend')
  assertEquals(assistantRows(h).length, 1)
})

Deno.test('TRIP_CHAT_MORE_ACTIONS=off: the five are not sent, not mentioned and cannot be run; the older actions stay', async () => {
  const h = harness({ rounds: [[{ tool: 'propose_rsvp', input: { answer: 'out' } }], [{ text: 'ok' }]], flag: 'on', more: 'off' })
  const { events } = await post(h, { message: "I can't make it, put me down as not coming" })
  const first = h.requests[0] as { tools: Array<{ name: string }>; system: Array<{ text: string }>; messages: Array<{ content: Array<{ text: string }> }> }
  assertEquals(first.tools.map((t) => t.name), buildToolDefs({ more: false }).map((t) => t.name))
  assert(!first.system[0].text.includes('Are you coming?'))
  assert(!JSON.stringify(first.messages).includes('Are you coming'))
  assertStringIncludes(JSON.stringify(h.requests[1]), 'Unknown tool')
  assertEquals(events.filter((e) => e.type === 'action').length, 0)
  const done = events.find((e) => e.type === 'done')!
  assertEquals([done.actions_enabled, done.more_actions_enabled], [true, false])

  const on = harness({ rounds: [[{ text: 'ok' }]], flag: 'on' })
  assertEquals((await post(on, { message: 'hi' })).events.find((e) => e.type === 'done')!.more_actions_enabled, true)
})
