// Round 3 money review, S1: a balance carried into another trip is owed there, so the daily email and the assistant (both read this snapshot) no longer ask for it on the trip it
// came from. The same rule as trip_ledger_minor (20261224140000).
import { assertEquals } from 'jsr:@std/assert@1'
import { fetchSnapshotData, snapshotBalances } from './snapshot.ts'
import { FakeDb } from '../../auto-chase/testing.ts'

const A = '10000000-0000-4000-8000-000000000001'
const B = '10000000-0000-4000-8000-000000000002'
const E = '40000000-0000-4000-8000-000000000001'
const SAM = '20000000-0000-4000-8000-000000000001'
const OLIVIA = '20000000-0000-4000-8000-000000000002'
const GONE = '20000000-0000-4000-8000-000000000003'
const NOW = new Date('2026-12-24T12:00:00Z')

const world = (carryovers: Array<Record<string, unknown>>, otherBase = 'GBP') =>
  new FakeDb({
    trips: [
      { id: A, name: 'A', status: 'trip_completed', start_date: '2026-08-01', end_date: '2026-08-05', base_currency: 'GBP' },
      { id: B, name: 'B', status: 'trip_completed', start_date: '2026-09-01', end_date: '2026-09-05', base_currency: otherBase },
    ],
    trip_participants: [SAM, OLIVIA].map((u) => ({ trip_id: A, user_id: u, active: true, role: 'participant', confirmation_status: 'confirmed' })),
    users: [SAM, OLIVIA].map((id) => ({ id, full_name: id, first_name: id })),
    expenses: [{ id: E, trip_id: A, paid_by: OLIVIA, amount: 100, currency: 'GBP', fx_rate: null, ai_parsed: false, status: null, option_id: null, created_at: '2026-08-02T00:00:00Z' }],
    expense_splits: [SAM, OLIVIA].map((u, i) => ({ id: `s${i}`, expense_id: E, user_id: u, amount: 50 })),
    settlement_carryovers: carryovers,
  })
const line = (from: string, to: string, extra: Record<string, unknown> = {}) => ({ id: 'c1', trip_id: B, source_trip_id: A, from_user_id: from, to_user_id: to, amount: 50, currency: 'GBP', created_at: '2026-09-06T00:00:00Z', ...extra })
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const balances = async (db: FakeDb, trip = A) => snapshotBalances((await fetchSnapshotData(db as any, trip))!, NOW)

Deno.test('nothing carried: the debt is asked for', async () => {
  assertEquals(await balances(world([])), { [SAM]: -50, [OLIVIA]: 50 })
})
Deno.test('carried out: not asked for on the trip it came from', async () => {
  assertEquals(await balances(world([line(SAM, OLIVIA)])), { [SAM]: 0, [OLIVIA]: 0 })
})
Deno.test('carried out to a trip that does not count it (another currency): still asked for', async () => {
  assertEquals(await balances(world([line(SAM, OLIVIA)], 'EUR')), { [SAM]: -50, [OLIVIA]: 50 })
})
Deno.test('a line naming somebody who is not on the source trip changes nothing there', async () => {
  assertEquals(await balances(world([line(GONE, OLIVIA)])), { [SAM]: -50, [OLIVIA]: 50 })
})
