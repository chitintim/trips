/**
 * The edge copy of the ledger rule against the shared parity corpus (ledgerParityCases.json). The client (vitest) and the database
 * (pglite part 92_ledger.mjs -> trip_ledger_minor) read the very same file and expect the very same nets.
 *
 * Run: npx -y deno test --no-lock --allow-read --node-modules-dir=none supabase/functions/_shared/money/ledgerParity.test.ts
 */
import { assertEquals } from 'jsr:@std/assert@1'
import { computeBalances, withMoneyParticipants } from './balances.ts'
import { amountToBaseMinor, convertToBaseMinor, distributeByWeights, planShares, toMinorExact } from './minorUnits.ts'
import type { ExpenseWithDetails, Settlement, SettlementCarryover } from './balanceTypes.ts'
import corpus from './ledgerParityCases.json' with { type: 'json' }

// deno-lint-ignore no-explicit-any
type Any = any

function toExpenses(c: Any): ExpenseWithDetails[] {
  return c.expenses.map((e: Any) => {
    const itemised = !!e.itemised
    return {
      id: e.id, description: e.description, amount: Number(e.amount), currency: e.currency, fx_rate: e.fx_rate == null ? null : Number(e.fx_rate), paid_by: e.paid_by, payment_date: '2026-08-01',
      ai_parsed: itemised, status: itemised ? 'pending_allocation' : null,
      splits: (e.splits ?? []).map((s: Any) => ({ user_id: s.user_id, amount: Number(s.amount) })),
      line_items: itemised ? e.itemised.lines.map((l: Any, i: number) => ({ id: l.id, expense_id: e.id, line_number: i + 1, name_original: 'x', name_english: null, quantity: 1, unit_price: Number(l.total), subtotal: Number(l.total), total_amount: Number(l.total) })) : [],
      claims: itemised ? e.itemised.claims.map((k: Any) => ({ expense_id: e.id, line_item_id: k.line_id, user_id: k.user_id, quantity_claimed: 1, amount_owed: Number(k.amount_owed) })) : [],
      allocation_link: null,
    } as unknown as ExpenseWithDetails
  })
}

Deno.test('the corpus has enough cases and every base exponent', () => {
  assertEquals((corpus.cases as Any[]).length >= 40, true)
  const bases = new Set((corpus.cases as Any[]).map((c) => c.base))
  for (const b of ['GBP', 'EUR', 'JPY', 'KWD']) assertEquals(bases.has(b), true)
})

for (const c of corpus.cases as Any[]) {
  Deno.test(`ledger parity: ${c.name}`, () => {
    const expenses = toExpenses(c)
    const settlements = c.settlements.map((s: Any, i: number) => ({ id: `s${i}`, trip_id: 't', from_user_id: s.from, to_user_id: s.to, amount: Number(s.amount), currency: s.currency, status: s.status, created_by: s.from, settled_at: '', created_at: '', notes: null, payment_method: null })) as Settlement[]
    const carryovers = c.carryovers.map((k: Any, i: number) => ({ id: `c${i}`, trip_id: 't', from_user_id: k.from, to_user_id: k.to, amount: Number(k.amount), currency: k.currency, created_by: k.from, created_at: '', source_trip_id: 's' })) as SettlementCarryover[]
    const ids = withMoneyParticipants(c.people, expenses, settlements, c.base, carryovers)
    const r = computeBalances(expenses, settlements, ids, c.base, carryovers)
    const net: Record<string, number> = {}
    for (const b of r.balances) net[b.userId] = b.netBalanceMinor
    assertEquals(net, c.expected.net)
    assertEquals(r.balances.reduce((a, b) => a + b.netBalanceMinor, 0), 0)
    assertEquals(r.groupTotalMinor, c.expected.groupTotalMinor)
    assertEquals(r.expensesMissingRate, c.expected.missingRateExpenseIds)
  })
}

Deno.test('conversion and rounding: the same golden figures as the client suite', () => {
  assertEquals(toMinorExact(1.005, 'GBP'), 101)
  assertEquals(toMinorExact(-1.005, 'GBP'), -101)
  assertEquals(toMinorExact(12.3456, 'KWD'), 12346)
  assertEquals(convertToBaseMinor(1000, 'EUR', 'GBP', '0.8333'), 833)
  assertEquals(convertToBaseMinor(12000, 'JPY', 'GBP', '0.005'), 6000)
  assertEquals(convertToBaseMinor(54600, 'EUR', 'GBP', '0.8925'), 48731)
  assertEquals(convertToBaseMinor(1234, 'EUR', 'KWD', '0.3333'), 4113)
  assertEquals(amountToBaseMinor(98765, 'JPY', 'GBP', 0.004615952732644018), 45589)
})

Deno.test('shares: largest remainder, ties to the smaller id, payer carries a split with no weight', () => {
  const m = distributeByWeights(2, [{ key: 'c', weight: 1 }, { key: 'a', weight: 1 }, { key: 'b', weight: 1 }])!
  assertEquals([m.get('a'), m.get('b'), m.get('c')], [1, 1, 0])
  const shares = planShares(833, [{ userId: 'a', amountSrcMinor: 334 }, { userId: 'b', amountSrcMinor: 333 }, { userId: 'c', amountSrcMinor: 333 }], 'a')
  assertEquals([...shares.values()].reduce((x, y) => x + y, 0), 833)
  assertEquals(planShares(500, [], 'p'), new Map([['p', 500]]))
})
