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
