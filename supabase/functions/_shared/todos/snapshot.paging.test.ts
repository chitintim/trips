// MON-5: the server snapshot must not silently work on 1,000 rows when an itemised receipt has more split, line or claim rows than that.
import { assertEquals } from 'jsr:@std/assert@1'
import { fetchSnapshotData } from './snapshot.ts'
import { FakeDb } from '../../auto-chase/testing.ts'

Deno.test('splits, lines and claims are read in full when there are more than 1,000 of each', async () => {
  const TRIP = '10000000-0000-4000-8000-000000000001'
  const E = '40000000-0000-4000-8000-000000000001'
  const n = 1300
  const id = (p: number, i: number) => `${p}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
  const db = new FakeDb({
    trips: [{ id: TRIP, name: 'Japow', status: 'booking_details', start_date: '2027-03-01', end_date: '2027-03-07', base_currency: 'GBP' }],
    trip_participants: [{ trip_id: TRIP, user_id: id(2, 1), active: true, role: 'organizer', confirmation_status: 'confirmed' }],
    users: [{ id: id(2, 1), full_name: 'Sam', first_name: 'Sam' }],
    expenses: [{ id: E, trip_id: TRIP, ai_parsed: true, status: 'pending_allocation', option_id: null, created_at: '2026-12-01T00:00:00Z' }],
    expense_splits: Array.from({ length: n }, (_, i) => ({ id: id(5, i), expense_id: E, user_id: id(2, 1), amount: 1 })),
    expense_line_items: Array.from({ length: n }, (_, i) => ({ id: id(6, i), expense_id: E, line_number: i, quantity: 1, total_amount: 1 })),
    expense_item_claims: Array.from({ length: n }, (_, i) => ({ id: id(7, i), expense_id: E, line_item_id: id(6, i), user_id: id(2, 1), quantity_claimed: 1 })),
  })
  // deno-lint-ignore no-explicit-any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await fetchSnapshotData(db as any, TRIP)
  assertEquals(data?.expenses[0].splits.length, n)
  assertEquals(data?.expenses[0].line_items.length, n)
  assertEquals(data?.expenses[0].claims.length, n)
})
