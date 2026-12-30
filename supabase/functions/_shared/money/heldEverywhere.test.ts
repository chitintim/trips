import { payOnHold } from './position.ts'
import { payGate } from './payGate.ts'
import { holdWords } from './positionWords.ts'
/**
 * Held payments, server side (review 143 item 2; 147 HP 1): the reminder email, the assistant's tools, the to-dos and the nudge give the answer
 * Settle up gives, on the shared cases in heldCases.json (the app's twin: src/features/expenses/settle-up/heldEverywhere.test.ts).
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none supabase/functions/_shared/money/heldEverywhere.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import held from './heldCases.json' with { type: 'json' }
import { baseTrip, notifications, person, user, world } from '../../auto-chase/scenario.ts'
import { assembleTripSnapshot, type SnapshotData } from '../todos/snapshot.ts'
import { computeInfo, computeTodos, computeWaitingOn } from '../todos/computeTodos.ts'

// deno-lint-ignore no-explicit-any
type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any -- the cases are read as loose rows
const NOW = new Date('2027-03-20T09:00:00Z')

/** The case as database rows of a finished, frozen trip. */
function rows(c: Any, frozen = true) {
  const trip = baseTrip({ base_currency: 'GBP', settlement_snapshot: frozen ? { frozen_at: '2027-03-10' } : null })
  const at = (r: Any) => ({ ...r, trip_id: trip.id })
  return {
    trip,
    trip_participants: held.people.map((u) => ({ trip_id: trip.id, user_id: u, active: true, role: u === 'olivia' ? 'organizer' : 'participant', confirmation_status: 'confirmed' })),
    users: held.people.map((u) => ({ id: u, first_name: u, full_name: u })),
    expenses: (c.expenses as Any[]).map(at),
    expense_splits: (c.expenses as Any[]).flatMap((e) => e.splits.map((s: Any) => ({ expense_id: e.id, ...s }))),
    settlements: (c.settlements as Any[]).map(at),
  }
}

const snapshotData = (c: Any, frozen = true) => {
  const r = rows(c, frozen)
  return {
    trip: r.trip, participants: r.trip_participants, allParticipants: r.trip_participants, sections: [], votes: [], passes: { rows: [], available: true },
    actions: [], checklists: [], expenses: c.expenses, claimResponses: { rows: [], available: true }, settlements: r.settlements, carryovers: [], timeline: [], bookings: [],
  } as unknown as SnapshotData
}

for (const c of held.cases as Any[]) {
  const isHeld = c.held.includes(c.payer)
  Deno.test(`reminder email: ${c.name}`, async () => {
    const r = rows(c)
    const w = world({
      trips: [r.trip], trip_actions: [], users: held.people.map((u) => user(u, u)), trip_participants: held.people.map((u) => person(r.trip.id, u, u === 'olivia' ? { role: 'organizer' } : {})),
      expenses: r.expenses, expense_splits: r.expense_splits, settlements: r.settlements,
    })
    await w.run()
    assertEquals(notifications(w.db, { kind: 'unpaid_settlement' }).map((n) => n.user_id), isHeld ? [] : [c.payer])
  })

  // the organiser's "Freeze balances" line, which the assistant reads out (get_waiting_on)
  Deno.test(`the line under "Freeze balances": ${c.name}`, () => {
    const line = computeWaitingOn(assembleTripSnapshot(snapshotData(c, false), NOW), NOW).byItem.find((i) => i.id.endsWith(':freeze'))?.detail ?? ''
    if (isHeld) assertEquals(line, '1 person has a payment not confirmed yet')
    else assert(!line.includes('waiting to be confirmed'), line)
  })

  Deno.test(`to-dos and the line under them: ${c.name}`, () => {
    for (const frozen of [true, false]) {
      const s = assembleTripSnapshot(snapshotData(c, frozen), NOW)
      const asked = [...computeTodos(s, c.payer, NOW).filter((t) => t.kind === 'pay'), ...computeInfo(s, c.payer, NOW)]
      assert(isHeld ? asked.length === 0 : asked.length > 0, `${frozen ? 'frozen' : 'not frozen'}: ${JSON.stringify(asked.map((a) => ('title' in a ? a.title : a.text)))}`)
    }
  })
}

// review 166 M1 and 170 S1: the email says it is "counting" money exactly where the listed amount was computed with it (sent before the list); money sent
// after the list is said not to be in it. Either once, however many payments are listed.
for (const [when, at] of [['before', '2026-08-01T00:00:00Z'], ['after', '2026-08-05T00:00:00Z']] as const) {
  Deno.test(`the reminder email of a real debtor, money sent to them ${when} the list was made`, async () => {
    const c = (held.cases as Any[]).find((x) => x.name === 'a debt that stood before the waiting money')
    const r = rows(c)
    const listed = r.settlements.find((s: Any) => s.status === 'suggested' && s.from_user_id === c.payer)
    const settlements = [
      ...r.settlements.map((s: Any) => ({ ...s, created_at: s.status === 'suggested' ? '2026-08-02T00:00:00Z' : at })),
      { ...listed, id: 'second-listed', amount: 1, created_at: '2026-08-02T00:00:00Z' },
    ]
    const w = world({
      trips: [r.trip], trip_actions: [], users: held.people.map((u) => user(u, u)), trip_participants: held.people.map((u) => person(r.trip.id, u, u === 'olivia' ? { role: 'organizer' } : {})),
      expenses: r.expenses, expense_splits: r.expense_splits, settlements,
    })
    await w.run()
    const sent = JSON.stringify(w.sender)
    assert(!sent.includes('Counting') === (when === 'after'), sent.slice(0, 2000))
    const text = (w.sender as Any).sent[0].text as string
    assertEquals(text.split("olivia says they sent you £40.00. Pay what's listed as it is; the £40.00 is separate and waits for you to confirm it.").length - 1, when === 'after' ? 1 : 0, text)
    assertEquals(text.split('Counting the £40.00 olivia says they sent you. Check that in Money before you pay.').length - 1, when === 'before' ? 1 : 0, text)
  })
}

// triage A3, review 171 M2: nobody whose rows an open question could change is told they can pay now.
Deno.test('the to-do line does not invite paying while the payment looks recorded twice', () => {
  const at = '2027-03-10T00:00:00Z'
  const row = (id: string) => ({ id, from_user_id: 'ben', to_user_id: 'anna', amount: 30, currency: 'GBP', status: 'marked_paid', created_at: at, receipt_disputed_at: null })
  const spent = (id: string, payer: string, debtor: string, amount: number) => ({ id, paid_by: payer, amount, currency: 'GBP', splits: [{ user_id: debtor, amount }], claims: [], line_items: [], ai_parsed: false, status: null, fx_rate: null })
  const sent = (id: string, from: string, to: string, amount: number) => ({ ...row(id), from_user_id: from, to_user_id: to, amount })
  const world = (expenses: unknown[], settlements: unknown[], frozen = false) => ({ expenses, settlements, participantIds: ['anna', 'ben', 'cal', 'dee'], baseCurrency: 'GBP', frozen }) as Any
  // Anna owes Ben £60, and Cal wrote £40 to Ben down twice: if both arrived Ben is owed less and Anna pays Cal too
  const payee = [spent('e1', 'ben', 'anna', 60), spent('e2', 'ben', 'cal', 40)]
  assertEquals(payOnHold(world(payee, [sent('a', 'cal', 'ben', 40), sent('b', 'cal', 'ben', 40)]), 'anna'), 2)
  assertEquals(payOnHold(world(payee, [sent('a', 'cal', 'ben', 40)]), 'anna'), 0)
  // Cal wrote £10 to Dee down twice: whatever the answer, Anna pays Ben £100
  const apart = [spent('e1', 'ben', 'anna', 100), spent('e2', 'dee', 'cal', 10)]
  assertEquals(payOnHold(world(apart, [sent('a', 'cal', 'dee', 10), sent('b', 'cal', 'dee', 10)]), 'anna'), 0)
  // after a freeze the listed payments stand: only the payer's own
  const listed = { ...sent('l', 'anna', 'ben', 60), status: 'suggested' }
  assertEquals(payOnHold(world(payee, [sent('a', 'cal', 'ben', 40), sent('b', 'cal', 'ben', 40), listed], true), 'anna'), 0)
  assertEquals(payOnHold(world(payee, [sent('a', 'cal', 'ben', 40), sent('b', 'cal', 'ben', 40), listed], true), 'cal'), 2)
  // nothing listed for her and she still owes: asked from the fewest payments, so anybody's question can move it (181 ruling 4)
  assertEquals(payOnHold(world(payee, [sent('a', 'cal', 'ben', 40), sent('b', 'cal', 'ben', 40)], true), 'anna'), 2)
  const gate = payGate(world(payee, [sent('a', 'cal', 'ben', 40), sent('b', 'cal', 'ben', 40)]), 'anna')
  assert(gate.kind === 'onHold')
  assertEquals(holdWords(gate.hold, 'anna', 'anna', (id) => id), "cal's two £40.00 payments to ben look the same, so hold off paying. ben sorts that out, and there's nothing for you to do until then.")
})
