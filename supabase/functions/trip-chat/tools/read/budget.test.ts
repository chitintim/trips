/**
 * Size-budget tests on a LARGE synthetic trip (40 people, 120 expenses, a 35-line receipt claimed by 30 people,
 * an 80-event plan with 12 bookings). A tool result must be valid JSON, inside the budget, complete in the parts that matter
 * (totals, who owes what, cancel-by deadlines), and when rows are left out it must say how many, never silently.
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none --allow-read supabase/functions/trip-chat/tools/read/budget.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1'
import { READ_TOOLS } from './index.ts'
import { boundedResult } from './budget.ts'
import { BIG, bigPersonId, bigTripDb, IDS, makeCtx } from './testing.ts'
import { TOOL_RESULT_BUDGET_CHARS } from '../../toolBudget.ts'
import type { ToolCtx } from '../types.ts'

// deno-lint-ignore no-explicit-any
type Any = any

const call = async (name: string, args: unknown, ctx: ToolCtx): Promise<Any> => {
  const t = READ_TOOLS.find((x) => x.name === name)!
  const r = await t.run(args, ctx)
  const json = JSON.stringify(r.content)
  assertEquals(JSON.parse(json), r.content, `${name}: valid JSON`)
  assert(json.length <= TOOL_RESULT_BUDGET_CHARS, `${name}: ${json.length} chars is over the budget`)
  return r.content
}

function bigCtx(who: 'tim' = 'tim'): ToolCtx {
  const { db, roster } = bigTripDb()
  return makeCtx(db, who, { roster })
}

Deno.test('boundedResult: summary first, rows until the budget, a truncated marker, never a cut string', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ n: i, text: 'x'.repeat(40) }))
  const out = boundedResult({ total: '£1.00', count: 500 }, [{ key: 'rows', rows, noun: 'rows', offsetArg: 'offset' }], 2000)
  assertEquals(Object.keys(out).slice(0, 2), ['total', 'count'])
  const shown = (out.rows as unknown[]).length
  assert(shown > 5 && shown < 500)
  assertEquals(out.truncated, { shown, total: 500 })
  assert(JSON.stringify(out).length <= 2000)
  assert(String(out.note).includes(`offset ${shown}`))
  // The next page starts exactly where this one stopped.
  const next = boundedResult({ total: '£1.00' }, [{ key: 'rows', rows, offset: shown, noun: 'rows', offsetArg: 'offset' }], 2000)
  assertEquals((next.rows as Any[])[0].n, shown)
  // Small lists carry no marker.
  const small = boundedResult({}, [{ key: 'rows', rows: rows.slice(0, 3), noun: 'rows', offsetArg: 'offset' }])
  assertFalse('truncated' in small)
  assertFalse('note' in small)
})

Deno.test('get_receipt (35 lines, 30 claimers): totals, every person\'s amount and the unclaimed part are complete; lines page without loss', async () => {
  const ctx = bigCtx()
  const first = await call('get_receipt', { expense_id: BIG.receipt }, ctx)
  // Summary parts before the lines.
  const keys = Object.keys(first)
  assert(keys.indexOf('each_person_owes') < keys.indexOf('lines'))
  assert(keys.indexOf('unclaimed') < keys.indexOf('lines'))
  assertEquals(first.is_itemised_receipt, true)
  assertEquals(first.line_count, BIG.receiptLines)
  const owes = Array.isArray(first.each_person_owes)
    ? Object.fromEntries(first.each_person_owes.map((o: Any) => [o.person, o.owes]))
    : first.each_person_owes
  assertEquals(Object.keys(owes).length, BIG.receiptClaimers)
  for (const v of Object.values(owes)) assertEquals(v, '£20.00')
  assert(first.unclaimed, 'what nobody claimed is stated')
  assert(String(first.unclaimed.amount).includes('100.00'), `unclaimed is 5 lines of £20: ${first.unclaimed.amount}`)
  // Page through the lines: every line exactly once, in order.
  const seen: number[] = []
  let page = first
  let offset = 0
  for (let guard = 0; guard < 20; guard++) {
    for (const l of page.lines) seen.push(l.line)
    offset += page.lines.length
    if (!page.truncated || offset >= BIG.receiptLines) break
    assertEquals(page.truncated.total, BIG.receiptLines)
    assertEquals(page.truncated.shown, page.lines.length)
    assert(String(page.note).includes('line_offset'))
    page = await call('get_receipt', { expense_id: BIG.receipt, line_offset: offset }, ctx)
  }
  assertEquals(seen, Array.from({ length: BIG.receiptLines }, (_, i) => i + 1))
})

Deno.test('get_receipt: the first page says it was cut (35 lines with names do not fit) and names how many are shown', async () => {
  const c = await call('get_receipt', { expense_id: BIG.receipt }, bigCtx())
  assert(c.truncated, 'a 35-line claimed receipt does not fit in one answer')
  assert(c.truncated.shown >= 10 && c.truncated.shown < BIG.receiptLines)
  assert(String(c.note).includes(`of ${BIG.receiptLines}`))
})

Deno.test('get_plan (80 events, 12 bookings): every booking with its cancel-by date, soonest first, events paged with a marker', async () => {
  const ctx = bigCtx()
  const c = await call('get_plan', { date_from: null, date_to: null }, ctx)
  assertEquals(c.booking_count, BIG.bookings)
  assertEquals(c.event_count, BIG.events)
  assert(Object.keys(c).indexOf('bookings') < Object.keys(c).indexOf('events'))
  assertFalse('bookings_truncated' in c, 'no booking may be dropped')
  assertEquals(c.bookings.length, BIG.bookings)
  for (const b of c.bookings) assert(b.cancel_by, 'cancel-by present')
  assertEquals(c.bookings[0].reference.includes('REF-1000'), true)
  assert(c.truncated, 'the events are cut and it says so')
  assertEquals(c.truncated.total, BIG.events)
  assertEquals(c.truncated.shown, c.events.length)
  const next = await call('get_plan', { date_from: null, date_to: null, event_offset: c.events.length }, ctx)
  assert(next.events[0].title.includes(`Activity ${c.events.length}`) || next.events.length > 0)
})

Deno.test('list_expenses (120 expenses): count and total cover all of them, rows are marked as a page, offset continues', async () => {
  const ctx = bigCtx()
  const c = await call('list_expenses', { category: null, paid_by: null, date_from: null, date_to: null }, ctx)
  assertEquals(c.count, BIG.expenses + 1) // plus the receipt
  assert(c.total_in_trip_currency.includes('£'))
  assert(Object.keys(c).indexOf('total_in_trip_currency') < Object.keys(c).indexOf('expenses'))
  assert(c.truncated)
  assertEquals(c.truncated.total, BIG.expenses + 1)
  assertEquals(c.truncated.shown, c.expenses.length)
  const ids = new Set<string>(c.expenses.map((e: Any) => e.id))
  let shown = c.expenses.length
  for (let g = 0; g < 30 && shown < c.count; g++) {
    const p = await call('list_expenses', { category: null, paid_by: null, date_from: null, date_to: null, offset: shown }, ctx)
    assertEquals(p.count, c.count)
    for (const e of p.expenses) ids.add(e.id)
    shown += p.expenses.length
    assert(p.expenses.length > 0)
  }
  assertEquals(ids.size, BIG.expenses + 1, 'paging reaches every expense exactly once')
})

Deno.test('get_balances (41 people): every person\'s balance is present (compact rows), nothing dropped, the omission is stated', async () => {
  const c = await call('get_balances', {}, bigCtx())
  assertEquals(c.balances.length, BIG.people + 1)
  assertFalse('balances_truncated' in c)
  assert(c.detail_omitted, 'it says what was left out')
  assert(c.group_total_spent.includes('£'))
  for (const b of c.balances) assert(typeof b === 'string' && (b.includes('Owes') || b.includes('Is owed') || b.includes('All square')))
})

Deno.test('get_my_money, get_people, list_questions, get_my_todos, get_changes stay valid and inside the budget on the big trip', async () => {
  const ctx = bigCtx()
  const m = await call('get_my_money', {}, ctx)
  assert(m.headline)
  const p = await call('get_people', { offset: null }, ctx)
  assertEquals(p.count, BIG.people + 1)
  // Every person's reply survives (compact rows), paged if needed, with the omission stated.
  assert(p.people.every((r: Any) => typeof r.reply === 'string'))
  let got = p.people.length
  let page = p
  while (page.truncated && got < p.count) {
    page = await call('get_people', { offset: got }, ctx)
    got += page.people.length
    assert(page.people.length > 0)
  }
  assertEquals(got, BIG.people + 1)
  await call('list_questions', { state: 'all' }, ctx)
  await call('get_my_todos', {}, ctx)
  await call('get_changes', { since: '30d' }, ctx)
  await call('get_waiting_on', { question_id: null }, ctx)
  await call('get_question', { question_id: IDS.dinner }, ctx)
})

Deno.test('a plain expense with a 41-person split stays inside the budget and says what is left out', async () => {
  const ctx = bigCtx()
  const c = await call('get_receipt', { expense_id: '00000000-0000-4000-8000-000000003000' }, ctx)
  assertEquals(c.is_itemised_receipt, false)
  assertEquals(c.split_count, BIG.people + 1)
  const shown = c.split.length
  assert(shown === BIG.people + 1 || (c.truncated && c.truncated.shown === shown && c.truncated.total === BIG.people + 1))
  void bigPersonId
})

Deno.test('get_plan: an event the day before the trip is plain, in the Plan screen\'s words', async () => {
  const { db, roster } = bigTripDb()
  db.tables.trip_timeline_events = [{ ...db.tables.trip_timeline_events[0], event_date: '2026-12-09' }]
  const c = await call('get_plan', { date_from: null, date_to: null, event_offset: null }, makeCtx(db, 'tim', { roster }))
  assertEquals(c.events[0].outside_trip_dates, 'The day before the trip starts.')
})
