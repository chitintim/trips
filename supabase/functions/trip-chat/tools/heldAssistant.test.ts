/**
 * Held payments in the assistant and the organiser's nudge (review 143 item 2; 147 HP 1), on the shared cases in _shared/money/heldCases.json:
 * somebody who owes only because of money not yet confirmed is never told to pay, offered a payment to record, or chased.
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none supabase/functions/trip-chat/tools/heldAssistant.test.ts
 */
import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import held from '../../_shared/money/heldCases.json' with { type: 'json' }
import { computeMyMoneyLine, getBalancesTool, getMyMoneyTool } from './read/money.ts'
import { baseDb, IDS, makeCtx, type FakeDb } from './read/testing.ts'
import { proposeRecordPayment } from './propose/recordPayment.ts'
import { supabaseNudgeReader, verifyNudge } from '../../nudge-draft/facts.ts'

// deno-lint-ignore no-explicit-any
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any -- the cases are read as loose rows
// the cases' two people, as two people of the fixture trip
const AS = { sam: 'sam', olivia: 'tim' } as const
const uid = (p: string) => IDS[AS[p as keyof typeof AS]]

function db(c: Any): FakeDb {
  const d = baseDb()
  d.tables.trips[0].settlement_snapshot = { frozen_at: '2026-11-15' }
  d.tables.expenses = (c.expenses as Any[]).map((e) => ({ ...e, trip_id: IDS.trip, paid_by: uid(e.paid_by) }))
  d.tables.expense_splits = (c.expenses as Any[]).flatMap((e) => e.splits.map((s: Any) => ({ id: `${e.id}-${s.user_id}`, expense_id: e.id, user_id: uid(s.user_id), amount: s.amount })))
  d.tables.expense_line_items = []
  d.tables.expense_item_claims = []
  d.tables.expense_allocation_links = []
  d.tables.settlements = (c.settlements as Any[]).map((s) => ({ ...s, trip_id: IDS.trip, from_user_id: uid(s.from_user_id), to_user_id: uid(s.to_user_id), created_by: uid(s.from_user_id) }))
  return d
}

const NOTHING_YET = /Nothing to pay back (until|while)/

for (const c of held.cases as Any[]) {
  const isHeld = c.held.includes(c.payer)
  const me = AS[c.payer as keyof typeof AS]

  Deno.test(`get_my_money and the digest line: ${c.name}`, async () => {
    const answer = (await getMyMoneyTool.run({}, makeCtx(db(c), me))).content as Any
    const line = (await computeMyMoneyLine(makeCtx(db(c), me)))!
    assertEquals(NOTHING_YET.test(answer.nothing_to_pay_yet ?? ''), isHeld, JSON.stringify(answer))
    assertEquals(NOTHING_YET.test(line), isHeld, line)
    assertEquals(answer.payments.some((p: Any) => p.state === 'to pay'), !isHeld, JSON.stringify(answer.payments))
  })

  Deno.test(`where a held person stands, in the app's words: ${c.name}`, async () => {
    const mine = (await getMyMoneyTool.run({}, makeCtx(db(c), me))).content as Any
    const all = (await getBalancesTool.run({}, makeCtx(db(c), me))).content as Any
    const line = (await computeMyMoneyLine(makeCtx(db(c), me)))!
    if (!isHeld) return assert(!/says? they sent you [^.]*would go back/.test(JSON.stringify(mine)), JSON.stringify(mine))
    const want = new RegExp('^' + c.headline.replace('{name}', '.+') + '$')
    assert(want.test(mine.headline), mine.headline)
    // the person's own row of the balances is worded the same, and nothing of theirs says they owe
    const row = all.balances.find((b: Any) => want.test(b.balance))
    assert(row, JSON.stringify(all.balances))
    for (const said of [mine.headline, mine.how_it_adds_up.join(' '), (mine.per_person ?? []).join(' '), line, JSON.stringify(row)]) assert(!/You owe\b|Owes |All square/.test(said), said)
  })

  Deno.test(`get_balances: ${c.name}`, async () => {
    const answer = (await getBalancesTool.run({}, makeCtx(db(c), me))).content as Any
    assertEquals(answer.payments.some((p: Any) => p.state === 'to pay'), !isHeld, JSON.stringify(answer.payments))
    assertEquals(answer.balances.some((b: Any) => b.nothing_to_pay_yet), isHeld, JSON.stringify(answer.balances))
  })

  Deno.test(`suggesting a payment to record: ${c.name}`, async () => {
    const d = db(c)
    d.tables.trips[0].settlement_snapshot = null
    d.tables.settlements = d.tables.settlements.filter((s) => s.status !== 'suggested')
    const input = { direction: 'i_paid', person_id: uid(c.receiver), amount: String(c.owes.toFixed(2)), currency: null, date: null, method: null, note: null }
    const r = await proposeRecordPayment.run(input, makeCtx(d, me, { actionsEnabled: true, admin: makeCtx(d, me).client }))
    // (a plain debt goes on to store a card, which this stand-in cannot do: only the refusal is looked at)
    const said = JSON.stringify(r.content)
    assertEquals(/Nothing to pay back|already recorded and waiting/.test(said), isHeld, said)
    if (isHeld) assert(r.is_error)
  })

  Deno.test(`the organiser's nudge: ${c.name}`, async () => {
    const d = db(c)
    const reader = supabaseNudgeReader(makeCtx(d, 'tim').client)
    const row = d.tables.settlements.find((s) => s.status === 'suggested')!
    const ask = verifyNudge(reader, { tripId: IDS.trip, targetUserId: uid(c.payer), blockerType: 'unpaid_settlement', entityId: row.id })
    if (!isHeld) return assertStringIncludes((await ask).detail, 'unpaid payment')
    const refused = await ask.then(() => '', (e) => String(e.message))
    assertStringIncludes(refused, 'until a payment is confirmed')
  })
}

// review 172 M1 and S2: on hold over a payment sent twice, the assistant says whose payment is being checked, asks for nothing and fills in nothing
Deno.test('on hold: get_my_money, get_balances and the digest line say so, and no "I paid" card is suggested', async () => {
  const c = (held.cases as Any[]).find((x) => !x.held.includes(x.payer))!
  const me = AS[c.payer as keyof typeof AS]
  const d = db(c)
  d.tables.trips[0].settlement_snapshot = null
  d.tables.expenses = [{ id: 'e', trip_id: IDS.trip, description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: uid('olivia'), status: null, ai_parsed: false, payment_date: '2026-11-02' }]
  d.tables.expense_splits = [{ id: 'e-s', expense_id: 'e', user_id: uid('sam'), amount: 200 }]
  const sent = (id: string) => ({ id, trip_id: IDS.trip, from_user_id: uid('sam'), to_user_id: uid('olivia'), amount: 10, currency: 'GBP', status: 'marked_paid', created_at: '2026-11-10T00:00:00Z', receipt_disputed_at: null })
  d.tables.settlements = [sent('a'), sent('b')]
  const words = /Your two £10\.00 payments to .+ look the same, so hold off paying\./
  const mine = (await getMyMoneyTool.run({}, makeCtx(d, me))).content as Any
  assert(words.test(mine.hold_off ?? ''), JSON.stringify(mine))
  assert(words.test((await computeMyMoneyLine(makeCtx(d, me)))!))
  const all = (await getBalancesTool.run({}, makeCtx(d, me))).content as Any
  assert(all.balances.some((b: Any) => b.on_hold), JSON.stringify(all.balances))
  const input = { direction: 'i_paid', person_id: uid('olivia'), amount: '190.00', currency: null, date: null, method: null, note: null }
  const r = await proposeRecordPayment.run(input, makeCtx(d, me, { actionsEnabled: true, admin: makeCtx(d, me).client }))
  assert(r.is_error && words.test(JSON.stringify(r.content)), JSON.stringify(r.content))
})
