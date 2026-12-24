// The second set of actions: claim my items, "I wasn't there", RSVP, record a payment, edit a to-do.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { assertRefused, assertStored, call } from './helpers.ts'
import { ANA, baseTables, BEN, makeCtx, ME, organiser, OUT, type Row, SAM, STRANGER, TODO_EVERYONE, TODO_MINE, TODO_SAMS, TRIP } from './testing.ts'
import { MORE_ACTION_TOOLS } from './index.ts'
import { buildToolDefs } from '../../registry.ts'

const RECEIPT = '70000000-0000-4000-8000-0000000000b1'
const RAMEN = '71000000-0000-4000-8000-000000000001'
const BEER = '71000000-0000-4000-8000-000000000002'
const SERVICE = '71000000-0000-4000-8000-000000000003'

interface Opts {
  trip?: Row
  people?: Record<string, Row>
  expense?: Row
  claims?: Row[]
  responses?: Row[]
  settlements?: Row[]
  todos?: Row[]
}

function tables(o: Opts = {}) {
  const t = baseTables()
  const trip = { id: TRIP, name: 'Alps', location: 'Chamonix', start_date: '2026-12-05', end_date: '2026-12-12', status: 'booking_details', base_currency: 'GBP', created_by: ME, confirmation_enabled: true, confirmation_deadline: '2026-11-25', capacity_limit: null, settlement_snapshot: null, time_zone: 'Europe/London', ...o.trip }
  t.trips = [trip]
  const person = (user_id: string, extra: Row = {}) => ({ trip_id: TRIP, user_id, role: 'participant', active: true, confirmation_status: 'confirmed', ...extra, ...(o.people?.[user_id] ?? {}) })
  t.trip_participants = [person(ME), person(SAM), person(ANA), person(BEN, { confirmation_status: 'pending' }), person(OUT, { confirmation_status: 'declined' })]
  t.users = [ME, SAM, ANA, BEN, OUT].map((id, i) => ({ id, full_name: ['Tim', 'Sam', 'Ana', 'Ben', 'Olly'][i], first_name: null }))
  t.expenses = [{ id: RECEIPT, trip_id: TRIP, description: 'Kuroushi', vendor_name: 'Kuroushi', amount: 33, currency: 'GBP', category: 'food', paid_by: SAM, payment_date: '2026-11-16', ai_parsed: true, status: 'ready', participant_ids: null, claims_sent_at: '2026-11-16T12:00:00Z', claim_deadline: '2026-11-30T12:00:00Z', claims_closed_at: null, leftover_mode: null, leftover_user_id: null, ...o.expense }]
  t.expense_line_items = [
    { id: RAMEN, expense_id: RECEIPT, line_number: 1, name_english: 'Ramen', name_original: 'ラーメン', quantity: 2, total_amount: 20, shared_by_all: false },
    { id: BEER, expense_id: RECEIPT, line_number: 2, name_english: 'Beer', name_original: 'ビール', quantity: 3, total_amount: 10, shared_by_all: false },
    { id: SERVICE, expense_id: RECEIPT, line_number: 3, name_english: 'Service', name_original: 'Service', quantity: 1, total_amount: 3, shared_by_all: true },
  ]
  t.expense_item_claims = (o.claims ?? []).map((c, i) => ({ id: `c${i}`, expense_id: RECEIPT, leftover_quantity: 0, leftover_amount: 0, source: 'self', created_by: c.user_id, ...c }))
  t.expense_splits = []
  t.expense_claim_responses = o.responses ?? []
  t.settlements = o.settlements ?? []
  t.settlement_carryovers = []
  if (o.todos) t.trip_actions = o.todos
  return t
}

const h = (o: Opts = {}, extra: Parameters<typeof makeCtx>[0] = {}) =>
  makeCtx({ tables: tables(o), trip: { confirmation_enabled: true, confirmation_deadline: '2026-11-25', ...(o.trip ?? {}) } as never, ...extra })

const claim = (lines: Array<[string, number]>) => ({ expense_id: RECEIPT, lines: lines.map(([line_item_id, quantity]) => ({ line_item_id, quantity })) })

Deno.test('claim: my ramen and one beer become one card with the exact amounts', async () => {
  const x = h()
  const row = assertStored(await call('propose_claim_items', claim([[RAMEN, 1], [BEER, 1]]), x), x)
  assertEquals(row.kind, 'claim_items')
  assertEquals(row.requires, 'review')
  assertEquals(row.params, { expense_id: RECEIPT, lines: [{ line_item_id: RAMEN, quantity: 1 }, { line_item_id: BEER, quantity: 1 }] })
  assertEquals(row.preview.lines.map((l: Row) => [l.name, l.amount_text]), [['Ramen', '£10.00'], ['Beer', '£3.33']])
  assertEquals(row.basis.my_quantities, { [RAMEN]: 0, [BEER]: 0 })
})

Deno.test('claim: taking the last of a line costs exactly what the others left', async () => {
  const x = h({ claims: [{ user_id: ANA, line_item_id: BEER, quantity_claimed: 2, amount_owed: 6.67 }] })
  const row = assertStored(await call('propose_claim_items', claim([[BEER, 1]]), x), x)
  assertEquals(row.preview.lines[0].amount_text, '£3.33')
})

Deno.test('claim: every refusal the database would make is made before a card', async () => {
  const cases: Array<[Opts, unknown, RegExp]> = [
    [{}, claim([[STRANGER, 1]]), /not on this receipt/],
    [{}, claim([[SERVICE, 1]]), /shared by everyone/],
    [{}, claim([[RAMEN, 3]]), /left for you to claim/],
    [{ claims: [{ user_id: ANA, line_item_id: RAMEN, quantity_claimed: 2, amount_owed: 20 }] }, claim([[RAMEN, 1]]), /are 0 of "Ramen"/],
    [{ claims: [{ user_id: ME, line_item_id: RAMEN, quantity_claimed: 0.5, amount_owed: 5, source: 'shared' }] }, claim([[RAMEN, 1]]), /share picker/],
    [{ claims: [{ user_id: ME, line_item_id: RAMEN, quantity_claimed: 1, amount_owed: 10 }] }, claim([[RAMEN, 1]]), /already what you have/],
    [{ expense: { claims_closed_at: '2026-11-16T20:00:00Z' } }, claim([[RAMEN, 1]]), /closed/],
    [{ expense: { ai_parsed: false } }, claim([[RAMEN, 1]]), /not an itemised receipt/],
    [{ expense: { participant_ids: [SAM, ANA] } }, claim([[RAMEN, 1]]), /not on that receipt/],
    [{ responses: [{ expense_id: RECEIPT, user_id: ME, response: 'not_there' }] }, claim([[RAMEN, 1]]), /weren't there/],
    [{ trip: { settlement_snapshot: { transactions: [] } } }, claim([[RAMEN, 1]]), /frozen/],
  ]
  for (const [o, input, pattern] of cases) {
    const x = h(o)
    assertRefused(await call('propose_claim_items', input, x), x, pattern)
  }
})

Deno.test('claim: someone who is out but on the receipt may still claim (money)', async () => {
  const x = h({ expense: { participant_ids: [SAM, OUT] } }, { userId: OUT })
  assertStored(await call('propose_claim_items', claim([[RAMEN, 1]]), x), x)
})

Deno.test("not there: a card for me; refused for the payer, with my own items, after the deadline, before it was sent", async () => {
  const x = h()
  const row = assertStored(await call('propose_not_there', { expense_id: RECEIPT }, x), x)
  assertEquals([row.kind, row.params, row.basis.previous_response], ['not_there', { expense_id: RECEIPT }, null])
  const cases: Array<[Opts, Parameters<typeof makeCtx>[0], RegExp]> = [
    [{}, { userId: SAM }, /You paid/],
    [{ claims: [{ user_id: ME, line_item_id: BEER, quantity_claimed: 1, amount_owed: 3.33 }] }, {}, /Take those off first/],
    [{ expense: { claim_deadline: '2026-11-17T09:00:00Z' } }, {}, /time to reply/],
    [{ expense: { claims_sent_at: null } }, {}, /sent to everyone/],
    [{ responses: [{ expense_id: RECEIPT, user_id: ME, response: 'not_there' }] }, {}, /already said/],
    [{ trip: { settlement_snapshot: {} } }, {}, /frozen/],
  ]
  for (const [o, e, pattern] of cases) {
    const y = h(o, e)
    assertRefused(await call('propose_not_there', { expense_id: RECEIPT }, y), y, pattern)
  }
})

const pending = { confirmation_status: 'pending' }

Deno.test("rsvp: my reply only; full trip says waitlist; cancelled from going", async () => {
  let x = h({ people: { [ME]: pending } })
  let row = assertStored(await call('propose_rsvp', { answer: 'in' }, x), x)
  assertEquals(row.params, { answer: 'in', status: 'confirmed', user_id: ME })
  assertEquals([row.preview.will_waitlist, row.preview.reply_by_passed], [false, false])

  x = h({ people: { [ME]: pending }, trip: { capacity_limit: 2 } }) // Sam and Ana are going
  row = assertStored(await call('propose_rsvp', { answer: 'in' }, x), x)
  assertEquals([row.preview.will_waitlist, row.basis.will_waitlist], [true, true])

  x = h()
  row = assertStored(await call('propose_rsvp', { answer: 'out' }, x), x)
  assertEquals([row.params.status, row.basis.previous_status], ['cancelled', 'confirmed'])

  x = h({}, { userId: OUT }) // someone who said no may change their mind
  row = assertStored(await call('propose_rsvp', { answer: 'maybe' }, x), x)
  assertEquals(row.params.status, 'interested')
})

Deno.test('rsvp: refusals', async () => {
  const cases: Array<[Opts, string, RegExp]> = [
    [{}, 'in', /already down as going/],
    [{}, 'maybe', /cancel your place/],
    [{ people: { [ME]: { confirmation_status: 'declined' } } }, 'out', /already down as not coming/],
    [{ trip: { confirmation_enabled: false } }, 'in', /not asking/],
    [{ people: { [ME]: { active: false, confirmation_status: 'cancelled' } } }, 'in', /no longer on this trip/],
    [{ people: { [ME]: { confirmation_status: 'waitlist' } }, trip: { capacity_limit: 2 } }, 'in', /already on the waitlist/],
    // a free place is held for the waitlist: nobody jumps the queue
    [{ people: { [ME]: pending, [ANA]: { confirmation_status: 'waitlist' } }, trip: { capacity_limit: 2 } }, 'in', /waitlist first/],
  ]
  for (const [o, answer, pattern] of cases) {
    const x = h(o)
    assertRefused(await call('propose_rsvp', { answer }, x), x, pattern)
  }
  // there is no way to name another person
  const x = h()
  assertRefused(await call('propose_rsvp', { answer: 'in', person_id: SAM }, x), x, /Invalid input/)
})

const pay = (o: Record<string, unknown> = {}) => ({ direction: 'i_paid', person_id: SAM, amount: '10.00', currency: null, date: null, method: null, note: null, ...o })
/** I claimed a ramen on Sam's receipt, so I owe Sam £10. */
const owing: Opts = { claims: [{ user_id: ME, line_item_id: RAMEN, quantity_claimed: 1, amount_owed: 10 }] }

Deno.test('payment: what I owe can be recorded, with an idempotency id; a participant and an organiser alike', async () => {
  for (const x of [h(owing), organiser({ tables: tables(owing), trip: { confirmation_enabled: true } as never })]) {
    const row = assertStored(await call('propose_record_payment', pay(), x), x)
    assertEquals(row.requires, 'review')
    assertEquals([row.params.direction, row.params.other_user_id, row.params.amount_minor, row.params.currency, row.params.paid_on], ['i_paid', SAM, 1000, 'GBP', '2026-11-17'])
    assert(/^[0-9a-f-]{36}$/.test(row.params.client_id))
    assertEquals(row.basis.owes_minor, 1000)
  }
  // the receiver records it: allowed, as record_payment allows
  const y = h(owing, { userId: SAM })
  const row = assertStored(await call('propose_record_payment', pay({ direction: 'they_paid_me', person_id: ME }), y), y)
  assertEquals([row.params.direction, row.params.other_user_id], ['they_paid', ME])
})

Deno.test('payment: refusals follow record_payment', async () => {
  const waiting = (from: string, to: string) => [{ id: '80000000-0000-4000-8000-000000000001', trip_id: TRIP, from_user_id: from, to_user_id: to, amount: 10, currency: 'GBP', status: 'marked_paid' }]
  const cases: Array<[Opts, unknown, RegExp]> = [
    [{ trip: { settlement_snapshot: {} } }, pay(), /frozen/],
    [owing, pay({ person_id: ME }), /two different people/],
    [owing, pay({ person_id: STRANGER }), /not on this trip/],
    [owing, pay({ amount: '10.001' }), /not an amount/],
    [owing, pay({ amount: '0' }), /more than zero/],
    [owing, pay({ currency: 'JPY' }), /trip currency/],
    [owing, pay({ date: '2026-11-18' }), /hasn't happened/],
    [owing, pay({ amount: '40.00' }), /more than the person owes \(£10.00/],
    [{ ...owing, settlements: waiting(ME, SAM) }, pay(), /already recorded and not confirmed/],
    // a payment they already marked: confirm that one, never a second
    [{ settlements: waiting(SAM, ME) }, pay({ direction: 'they_paid_me', amount: '5' }), /confirm that payment/],
  ]
  for (const [o, input, pattern] of cases) {
    const x = h(o)
    assertRefused(await call('propose_record_payment', input, x), x, pattern)
  }
  // a payment between two other people cannot be expressed at all
  const x = h(owing)
  assertRefused(await call('propose_record_payment', { ...pay(), from_user_id: ANA }, x), x, /Invalid input/)
})

const todo = (id: string, o: Record<string, unknown> = {}) => ({ todo_ref: { source: 'action', id }, title: null, due: 'keep', due_date: null, ...o })
const todoRows = [
  { id: TODO_MINE, trip_id: TRIP, title: 'Book ferry', assigned_to: ME, created_by: ME, deadline_kind: 'fixed', due_date: '2026-11-20' },
  { id: TODO_SAMS, trip_id: TRIP, title: "Sam's task", assigned_to: SAM, created_by: SAM, deadline_kind: 'fixed', due_date: null },
  { id: TODO_EVERYONE, trip_id: TRIP, title: 'Pack passport', assigned_to: null, created_by: ME, deadline_kind: 'before_trip', due_date: null },
]

Deno.test('edit to-do: mine alone is a tap, a shared one is reviewed', async () => {
  let x = h({ todos: todoRows })
  let row = assertStored(await call('propose_edit_todo', todo(TODO_MINE, { due: 'date', due_date: '2026-11-22' }), x), x)
  assertEquals(row.requires, 'tap')
  assertEquals(row.params, { source: 'action', id: TODO_MINE, title: null, due: 'date', due_date: '2026-11-22' })
  assertEquals([row.preview.due_before, row.preview.due_after], ['Fri 20 Nov', 'Sun 22 Nov'])
  x = h({ todos: todoRows })
  row = assertStored(await call('propose_edit_todo', todo(TODO_EVERYONE, { title: 'Pack your passport' }), x), x)
  assertEquals([row.requires, row.params.title, row.params.due], ['review', 'Pack your passport', 'keep'])
})

Deno.test("edit to-do: not mine, not allowed by the screen, past dates and no change are refused", async () => {
  const others = [{ ...todoRows[0], created_by: SAM }]
  const cases: Array<[Opts, unknown, RegExp]> = [
    [{ todos: todoRows }, todo(TODO_SAMS, { title: 'x' }), /not one of your to-dos/],
    [{ todos: others }, todo(TODO_MINE, { title: 'x' }), /person who added/],
    [{ todos: todoRows }, todo(TODO_MINE, { due: 'date', due_date: '2026-11-01' }), /already passed/],
    [{ todos: todoRows }, todo(TODO_MINE, { title: 'Book ferry' }), /nothing to change/],
    [{ todos: todoRows, trip: { end_date: '2026-11-10', start_date: '2026-11-05', status: 'trip_completed' } }, todo(TODO_MINE, { title: 'x' }), /finished/],
  ]
  for (const [o, input, pattern] of cases) {
    const x = h(o)
    assertRefused(await call('propose_edit_todo', input, x), x, pattern)
  }
})

Deno.test('every new action: absent from the tool list and refused when actions are off; capped per message', async () => {
  const off = buildToolDefs({ actions: false }).map((t) => t.name)
  const on = buildToolDefs({ actions: true }).map((t) => t.name)
  assertEquals(on.filter((n) => !off.includes(n)).sort(), ['propose_claim_items', 'propose_edit_todo', 'propose_not_there', 'propose_record_payment', 'propose_rsvp'])
  const inputs: Record<string, unknown> = { propose_claim_items: claim([[RAMEN, 1]]), propose_not_there: { expense_id: RECEIPT }, propose_rsvp: { answer: 'out' }, propose_record_payment: pay(), propose_edit_todo: todo(TODO_MINE, { title: 'x' }) }
  for (const t of MORE_ACTION_TOOLS) {
    const x = h(owing, { actionsEnabled: false })
    const r = await call(t.name, inputs[t.name], x)
    assertEquals((r.content as { not_enabled?: boolean }).not_enabled, true, t.name)
    assertEquals(x.emitted.length, 0)
    const full = h(owing, { proposed: 5 })
    assertRefused(await call(t.name, inputs[t.name], full), full, /at most 5/)
  }
})

// Two cards for one payment carry one id, so record_payment() (one row per trip and client_id) writes once.
Deno.test('payment: saying it twice gives the same id; a payment on record since gives a new one, and one just recorded is not suggested again', async () => {
  const idOf = async (o: Opts, input: unknown = pay()) => {
    const x = h(o)
    return assertStored(await call('propose_record_payment', input, x), x).params
  }
  const first = await idOf(owing)
  assertEquals((await idOf(owing, pay({ method: 'Cash', note: 'again', date: '2026-11-16' }))).client_id, first.client_id)
  assert((await idOf(owing, pay({ amount: '9.00' }))).client_id !== first.client_id, 'another amount is another payment')

  const row = (o: Row = {}) => ({ id: '80000000-0000-4000-8000-000000000002', trip_id: TRIP, from_user_id: ME, to_user_id: SAM, amount: 4, currency: 'GBP', status: 'confirmed', created_at: '2026-11-10T10:00:00Z', ...o })
  const later = h({ ...owing, settlements: [row()] })
  const second = assertStored(await call('propose_record_payment', pay({ amount: '4.00' }), later), later)
  assertEquals(second.basis.seen_payment_ids, [row().id])
  assert(second.params.client_id !== (await idOf(owing, pay({ amount: '4.00' }))).client_id)

  // The same money recorded two minutes ago: no card, and the person is told it is there.
  const x = h({ ...owing, settlements: [row({ created_at: new Date(Date.parse('2026-11-17T10:00:00Z')).toISOString() })] })
  x.ctx.now = new Date('2026-11-17T10:02:00Z')
  assertRefused(await call('propose_record_payment', pay({ amount: '4.00' }), x), x, /already recorded/)
})

Deno.test('the quoted text on a payment note and a to-do says who wrote it, from the trip\'s own rows', async () => {
  const rows = [{ ...todoRows[0], created_by: SAM }, todoRows[1]]
  const x = h({ todos: rows }, { me: { canManageTrip: true } })
  const stored = assertStored(await call('propose_edit_todo', todo(TODO_MINE, { title: "Sam's task" }), x), x)
  assertEquals(stored.preview.content_origin.title.author_name, 'Sam')
  assertEquals(stored.preview.content_origin.current_title.author_name, 'Sam')
  const y = h({ ...owing, todos: todoRows })
  const paid = assertStored(await call('propose_record_payment', pay({ note: "Sam's task" }), y), y)
  assertEquals(paid.preview.content_origin.note.author_name, 'Sam')
})
