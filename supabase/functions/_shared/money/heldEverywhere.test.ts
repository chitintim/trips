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

// wording review 164, M6: somebody who really owes and has unconfirmed money coming in is reminded, and told to check it first
Deno.test('the reminder email of a real debtor with money coming in says the figure counts it', async () => {
  const c = (held.cases as Any[]).find((x) => x.name === 'a debt that stood before the waiting money')
  const r = rows(c)
  const w = world({
    trips: [r.trip], trip_actions: [], users: held.people.map((u) => user(u, u)), trip_participants: held.people.map((u) => person(r.trip.id, u, u === 'olivia' ? { role: 'organizer' } : {})),
    expenses: r.expenses, expense_splits: r.expense_splits, settlements: r.settlements,
  })
  await w.run()
  const sent = JSON.stringify(w.sender)
  assert(sent.includes('Counting the £40.00 olivia says they sent you. Check that in Money before you pay.'), sent.slice(0, 2000))
})
