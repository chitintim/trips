/**
 * The reminder emails and the assistant build their to-dos from this snapshot: "what you owe" is the position (review 115 section 1),
 * with waiting payments counted in both directions, and the words say that paying early is possible (section 7 rows 1 and 10).
 */
import { assertEquals } from 'jsr:@std/assert@1'
import { snapshotBalances, type SnapshotData } from './snapshot.ts'
import { computeInfo, computeTodos } from './computeTodos.ts'
import { FREEZE_BALANCES_SUBTITLE, freezeBalancesTitle, unblocksLabel } from './copy.ts'
import type { TripSnapshot } from './types.ts'

const NOW = new Date('2026-12-01T12:00:00Z')
const expense = { id: 'e', description: 'e', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'olivia', payment_date: '2026-08-01', ai_parsed: false, status: null, splits: [{ user_id: 'sam', amount: 100 }, { user_id: 'olivia', amount: 100 }], line_items: [], claims: [], allocation_link: null }
const trip = { id: 't', name: 'T', status: 'trip_completed', start_date: '2026-08-01', end_date: '2026-08-05', base_currency: 'GBP', confirmation_enabled: false, created_by: 'olivia', settlement_snapshot: null }
const people = ['sam', 'olivia'].map((id) => ({ user_id: id, role: id === 'olivia' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { first_name: id } }))
const data = (settlements: unknown[]) => ({ trip, participants: people, expenses: [expense], settlements, carryovers: [] }) as unknown as SnapshotData
const row = (from: string, to: string, amount: number) => ({ id: from + amount, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: '2026-08-06T00:00:00Z' })

Deno.test('snapshotBalances: a waiting payment is counted, whichever way it went', () => {
  assertEquals(snapshotBalances(data([]), NOW), { sam: -100, olivia: 100 })
  assertEquals(snapshotBalances(data([row('sam', 'olivia', 60)]), NOW), { sam: -40, olivia: 40 })
  assertEquals(snapshotBalances(data([row('olivia', 'sam', 40)]), NOW), { sam: -140, olivia: 140 })
  assertEquals(snapshotBalances(data([row('sam', 'olivia', 150)]), NOW), { sam: 50, olivia: -50 })
})

Deno.test('the to-do engine takes the figure as given and says one can pay already', () => {
  const settlements = [row('olivia', 'sam', 40)]
  const s = { trip, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses: [], settlements, balances: snapshotBalances(data(settlements), NOW), asks: { sam: { kind: 'pay', rows: [] } }, travelEvents: [], bookings: [] } as unknown as TripSnapshot
  assertEquals(computeInfo(s, 'sam', NOW).map((i) => i.text), ['You owe £140.00, counting the £40.00 olivia says they sent you. Check that in Money before you pay.'])
  const freeze = computeTodos(s, 'olivia', NOW).find((t) => t.id === 'org_setup:freeze')
  assertEquals([freeze?.title, freeze?.unblocks], ['Freeze balances', 1])
  assertEquals([freezeBalancesTitle, unblocksLabel(1), unblocksLabel(3)], ['Freeze balances', '1 person has something to pay', '3 people have something to pay'])
  assertEquals(/cannot pay|can't settle/.test(FREEZE_BALANCES_SUBTITLE), false)
})
