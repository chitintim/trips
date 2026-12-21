/**
 * A trip frozen before the one ledger rule, fully settled, whose exact ledger is 1-3p from zero for everyone: the assistant's money tool and the
 * reminder snapshot must not say "owes" / "is owed" / "You owe" for those pennies. (Twin of src/features/expenses/frozen/frozenPennies.test.ts.)
 */
import { assertEquals, assertNotEquals } from 'jsr:@std/assert@1'
import { computeMoney, myMoneyHeadline } from './money.ts'
import { snapshotBalances } from '../../../_shared/todos/snapshot.ts'
import type { SnapshotData } from '../../../_shared/todos/snapshot.ts'

// deno-lint-ignore no-explicit-any
type Any = any
const dinner = (id: string): Any => ({
  id, trip_id: 't', description: 'Dinner ' + id, amount: 10, currency: 'EUR', fx_rate: 0.8333, paid_by: 'a', payment_date: '2026-09-01', ai_parsed: false, status: null, line_items: [], claims: [],
  splits: [{ user_id: 'a', amount: 3.34 }, { user_id: 'b', amount: 3.33 }, { user_id: 'c', amount: 3.33 }],
})
const pay = (id: string, from: string, to: string, amount: number): Any => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, status: 'confirmed', currency: 'GBP', settled_at: '2026-09-10T00:00:00Z', created_at: '2026-09-10T00:00:00Z', notes: null })
const data = (snapshot: unknown): SnapshotData =>
  ({
    trip: { id: 't', status: 'trip_completed', start_date: '2026-08-30', end_date: '2026-09-02', base_currency: 'GBP', settlement_snapshot: snapshot },
    participants: ['a', 'b', 'c'].map((user_id) => ({ user_id })),
    expenses: [dinner('e1'), dinner('e2'), dinner('e3')],
    settlements: [pay('p1', 'b', 'a', 8.31), pay('p2', 'c', 'a', 8.31)],
    carryovers: [],
  }) as unknown as SnapshotData
const roster = ['a', 'b', 'c'].map((userId) => ({ userId, name: userId.toUpperCase(), role: null, active: true, confirmationStatus: null }))

for (const who of ['a', 'b', 'c']) {
  Deno.test(`frozen and settled, pennies of drift: the money tool says all square for ${who}`, () => {
    const h = myMoneyHeadline(computeMoney(data({ frozen: true })), { userId: who, roster })
    assertEquals(h.kind, 'settled')
    assertEquals(h.text, 'All square')
  })
}

Deno.test('the same pennies on an UNFROZEN trip stay exact (someone owes or is owed)', () => {
  const kinds = ['a', 'b', 'c'].map((who) => myMoneyHeadline(computeMoney(data(null)), { userId: who, roster }).kind)
  assertNotEquals(kinds.filter((k) => k === 'owe' || k === 'owed').length, 0)
})

Deno.test('get_balances: every balance on a frozen settled trip is balanced', () => {
  assertEquals(computeMoney(data({ frozen: true })).result.balances.every((b) => b.isBalanced && b.netBalanceMinor === 0), true)
})

Deno.test('reminder snapshot: frozen settled trip has zero balances (no "Settle up: you owe 0.0x" to-do), unfrozen keeps the pennies', () => {
  const now = new Date('2026-11-16T12:00:00Z')
  const frozen = snapshotBalances(data({ frozen: true }), now)!
  assertEquals(Object.values(frozen).every((v) => v === 0), true)
  const live = snapshotBalances(data(null), now)!
  assertEquals(Object.values(live).some((v) => v !== 0), true)
})
