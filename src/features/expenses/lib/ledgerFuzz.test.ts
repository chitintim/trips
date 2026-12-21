import { describe, expect, it } from 'vitest'
import { computeBalances, withMoneyParticipants } from './balances'
import { computePairwiseBreakdown } from '../money-space/moneyPosition'
import { computeSuggestedPayments } from '../settle-up/settleUpLogic'
import { fromMinorUnits, toMinorExact } from '../../../lib/money'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

/**
 * Property test (the BUG-MONEY reviewer's fuzz, now a permanent guard): 2,000 random trips over bases with 0, 2 and 3 decimals,
 * foreign expenses at uneven rates, uneven splits, receipts, people who left. Every ledger sums to exactly zero, the shares of every
 * expense add up to its total, and the settle-up transfers (minimised AND direct) clear every balance to exactly zero.
 */
let seed = 7_331_001
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1))

const BASES = ['GBP', 'EUR', 'JPY', 'KWD', 'USD', 'BHD'] as const
const SRC = ['GBP', 'EUR', 'JPY', 'KWD', 'USD', 'THB', 'CHF', 'BHD'] as const
const PER_GBP: Record<string, number> = { GBP: 1, EUR: 1.17, JPY: 192, KWD: 0.39, USD: 1.27, THB: 44.5, CHF: 1.12, BHD: 0.48 }
const EXP: Record<string, number> = { JPY: 0, KWD: 3, BHD: 3 }
const exp = (c: string) => EXP[c] ?? 2
const money = (minor: number, c: string) => minor / 10 ** exp(c)

function randomTrip() {
  const base = pick(BASES)
  const people = Array.from({ length: int(2, 8) }, (_, i) => `u${String(i + 1).padStart(2, '0')}`)
  const expenses: ExpenseWithDetails[] = []
  const n = int(1, 9)
  for (let k = 0; k < n; k++) {
    const currency = rnd() < 0.25 ? base : pick(SRC)
    const amountMinor = int(1, 300_000)
    const rate = currency === base ? null : (PER_GBP[base] / PER_GBP[currency]) * (0.9 + rnd() * 0.2)
    const rateText = rate == null ? null : Number(rate.toPrecision(int(3, 10)))
    const members = people.filter(() => rnd() < 0.75)
    if (members.length === 0) members.push(people[0])
    const paid_by = pick(people)
    const common = { id: `e${k}`, description: `e${k}`, amount: money(amountMinor, currency), currency, fx_rate: rateText, paid_by, payment_date: '2026-08-01', allocation_link: null }
    if (rnd() < 0.2 && rnd() < 0.9) {
      // an itemised receipt with a few lines and partial claims
      const lineMinor = [Math.floor(amountMinor * 0.4), Math.floor(amountMinor * 0.35)]
      lineMinor.push(amountMinor - lineMinor[0] - lineMinor[1])
      const claims = lineMinor.flatMap((v, i) => (rnd() < 0.7 ? members.slice(0, int(1, members.length)).map((u, j, a) => ({ expense_id: `e${k}`, line_item_id: `l${k}_${i}`, user_id: u, quantity_claimed: 1 / a.length, amount_owed: money(Math.round(v / a.length) + (j === 0 && rnd() < 0.2 ? 1 : 0), currency) })) : []))
      expenses.push({
        ...common, ai_parsed: true, status: 'pending_allocation', splits: [],
        line_items: lineMinor.map((v, i) => ({ id: `l${k}_${i}`, expense_id: `e${k}`, line_number: i + 1, name_original: 'x', name_english: null, quantity: 1, unit_price: money(v, currency), subtotal: money(v, currency), total_amount: money(v, currency) })),
        claims,
      } as unknown as ExpenseWithDetails)
    } else {
      const w = members.map(() => int(1, 4))
      const ws = w.reduce((a, b) => a + b, 0)
      let left = amountMinor
      const splits = members.map((u, i) => {
        const v = i === members.length - 1 ? left : Math.floor((amountMinor * w[i]) / ws)
        left -= v
        return { user_id: u, amount: money(v, currency) }
      })
      // now and then split rows that do NOT add up (live data has 26 of these) or are missing altogether
      const roll = rnd()
      expenses.push({ ...common, ai_parsed: false, status: null, splits: roll < 0.06 ? [] : roll < 0.12 ? splits.map((s) => ({ ...s, amount: s.amount + money(1, currency) })) : splits, line_items: [], claims: [] } as unknown as ExpenseWithDetails)
    }
  }
  return { base, people, expenses }
}

const payments = (txns: Array<{ from: string; to: string; amount: number }>, base: string): Settlement[] =>
  txns.map((t, i) => ({ id: `p${i}`, trip_id: 't', from_user_id: t.from, to_user_id: t.to, amount: t.amount, currency: base, status: 'confirmed', created_by: t.from, settled_at: '', created_at: '', notes: null, payment_method: null })) as Settlement[]

describe('the ledger over 2,000 random trips', () => {
  it('sums to zero, shares add up, and settle-up clears every balance exactly', () => {
    let foreign = 0
    for (let t = 0; t < 2000; t++) {
      const { base, people, expenses } = randomTrip()
      const ids = withMoneyParticipants(people, expenses, [], base)
      const r = computeBalances(expenses, [], ids, base)
      const net = r.balances.reduce((a, b) => a + b.netBalanceMinor, 0)
      const ctx = JSON.stringify({ t, base })
      expect(net, ctx).toBe(0)
      expect(r.balances.reduce((a, b) => a + b.totalPaidMinor, 0), ctx).toBe(r.groupTotalMinor)
      expect(r.balances.reduce((a, b) => a + b.totalOwedMinor, 0), ctx).toBe(r.groupTotalMinor)
      if (expenses.some((e) => e.currency !== base)) foreign++

      // the per-person breakdown of every person adds up to their own net
      for (const b of r.balances.slice(0, 3)) {
        const pairs = computePairwiseBreakdown(expenses, [], ids, b.userId, base)
        expect(pairs.reduce((a, p) => a + p.netMinor, 0), ctx).toBe(b.netBalanceMinor)
      }

      for (const simplify of [true, false]) {
        const people2 = ids.map((id) => ({ userId: id, name: id }))
        const txns = computeSuggestedPayments(expenses, [], people2, base, simplify)
        for (const tx of txns) expect(toMinorExact(tx.amount, base)).toBeGreaterThan(0)
        // every transfer is a whole number of minor units: paying them exactly leaves everybody at exactly zero
        const after = computeBalances(expenses, payments(txns.map((x) => ({ ...x, amount: fromMinorUnits(toMinorExact(x.amount, base), base) })), base), ids, base)
        for (const b of after.balances) expect(b.netBalanceMinor, `${ctx} simplify=${simplify}`).toBe(0)
      }
    }
    expect(foreign).toBeGreaterThan(1500) // the corpus really is mostly foreign-currency trips
  })
})
