import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeBalances, withMoneyParticipants } from '../../features/expenses/lib/balances'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../queries/useSettlements'

/**
 * The ledger parity corpus (supabase/functions/_shared/money/ledgerParityCases.json, made by scripts/ledger-compare/gen-parity-cases.ts)
 * is read by THREE suites: this one (client), the Deno test next to the edge mirror and the pglite part 92_ledger.mjs against the SQL
 * trip_ledger_minor(). Same inputs, same expected nets: the client, the edge and the database implement one rule.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const corpus = JSON.parse(readFileSync(resolve(__dirname, '../../../supabase/functions/_shared/money/ledgerParityCases.json'), 'utf8')) as { cases: Any[] }

export function toExpenses(c: Any): ExpenseWithDetails[] {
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

describe('ledger parity corpus', () => {
  it('has the cases the plan asks for', () => {
    expect(corpus.cases.length).toBeGreaterThanOrEqual(40)
    const bases = new Set(corpus.cases.map((c) => c.base))
    for (const b of ['GBP', 'EUR', 'JPY', 'KWD']) expect(bases.has(b)).toBe(true)
  })
  for (const c of corpus.cases) {
    it(`${c.name}: nets equal the corpus and sum to zero`, () => {
      const expenses = toExpenses(c)
      const settlements = c.settlements.map((s: Any, i: number) => ({ id: `s${i}`, trip_id: 't', from_user_id: s.from, to_user_id: s.to, amount: Number(s.amount), currency: s.currency, status: s.status, created_by: s.from, settled_at: '', created_at: '', notes: null, payment_method: null })) as Settlement[]
      const carryovers = c.carryovers.map((k: Any, i: number) => ({ id: `c${i}`, trip_id: 't', from_user_id: k.from, to_user_id: k.to, amount: Number(k.amount), currency: k.currency, created_by: k.from, created_at: '', source_trip_id: 's' })) as SettlementCarryover[]
      const ids = withMoneyParticipants(c.people, expenses, settlements, c.base, carryovers)
      const r = computeBalances(expenses, settlements, ids, c.base, carryovers)
      const net: Record<string, number> = {}
      for (const b of r.balances) net[b.userId] = b.netBalanceMinor
      expect(net).toEqual(c.expected.net)
      expect(r.balances.reduce((a, b) => a + b.netBalanceMinor, 0)).toBe(0)
      expect(r.groupTotalMinor).toBe(c.expected.groupTotalMinor)
      expect(r.expensesMissingRate).toEqual(c.expected.missingRateExpenseIds)
    })
  }
})
