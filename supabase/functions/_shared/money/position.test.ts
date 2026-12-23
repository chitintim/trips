/**
 * The one position rule (review 115 section 1): the cases of 1.2, and generated trips with payments in both directions.
 * The client twin of position.ts is byte-checked by scripts/check-contract-drift.mjs.
 *
 * Run: npx -y deno test --no-lock --node-modules-dir=none supabase/functions/_shared/money/position.test.ts
 */
import { assertEquals } from 'jsr:@std/assert@1'
import { countWaiting, findDuplicatePayments, positions } from './position.ts'
import type { ExpenseWithDetails, Settlement } from './balanceTypes.ts'

const expense = (id: string, paidBy: string, amount: number, shares: Record<string, number>, currency = 'GBP', fx: number | null = null): ExpenseWithDetails => ({
  id, description: id, amount, currency, fx_rate: fx, paid_by: paidBy, payment_date: '2026-08-01', ai_parsed: false, status: null,
  splits: Object.entries(shares).map(([user_id, a]) => ({ user_id, amount: a })), line_items: [], claims: [], allocation_link: null,
})
let n = 0
const pay = (from: string, to: string, amount: number, status = 'marked_paid', extra: Partial<Settlement> = {}): Settlement => ({
  id: `p${++n}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_by: from,
  settled_at: '2026-08-02T10:00:00Z', created_at: '2026-08-02T10:00:00Z', notes: null, payment_method: null, ...extra,
})
// A owes B 100.00
const DEBT = [expense('e', 'b', 200, { a: 100, b: 100 })]
const at = (settlements: Settlement[], expenses = DEBT) => {
  const p = positions({ expenses, settlements, participantIds: ['a', 'b'], baseCurrency: 'GBP' })
  return [p.get('a'), p.get('b')]
}

Deno.test('positions: every case of review 115 section 1.2', () => {
  assertEquals(at([]), [-10000, 10000])
  assertEquals(at([pay('a', 'b', 60)]), [-4000, 4000], 'waiting, part paid')
  assertEquals(at([pay('a', 'b', 100)]), [0, 0], 'waiting, paid in full')
  assertEquals(at([pay('b', 'a', 40)]), [-14000, 14000], 'waiting, sent the other way')
  assertEquals(at([pay('a', 'b', 150)]), [5000, -5000], 'waiting, more than the debt')
  assertEquals(at([pay('a', 'b', 40)], []), [4000, -4000], 'waiting, no debt between the two')
  assertEquals(at([pay('a', 'b', 60, 'confirmed')]), [-4000, 4000], 'received')
  assertEquals(at([pay('a', 'b', 40, 'marked_paid', { receipt_disputed_at: '2026-08-03T10:00:00Z' })]), [-6000, 6000], 'disputed still counts')
  assertEquals(at([pay('a', 'b', 40, 'suggested')]), [-10000, 10000], 'suggested is a proposal')
  assertEquals(at([pay('a', 'b', 40, 'marked_paid', { currency: 'JPY' })]), [-10000, 10000], 'another currency')
  assertEquals(at([pay('a', 'b', 100), pay('a', 'b', 100)]), [0, 0], 'looks recorded twice: once')
  assertEquals(at([pay('a', 'b', 100, 'confirmed'), pay('a', 'b', 100)]), [0, 0], 'one of the pair received: the other is not added')
  assertEquals(at([pay('a', 'b', 50), pay('a', 'b', 50, 'marked_paid', { created_at: '2026-08-05T10:00:00Z' })]), [0, 0], 'two days apart: two payments')
})

Deno.test('positions: a frozen trip settles a few pence of old rounding, last', () => {
  const yen = [expense('f', 'b', 1000, { a: 500, b: 500 }, 'JPY', 0.005)]
  const input = { expenses: yen, settlements: [pay('a', 'b', 2.49, 'confirmed')], participantIds: ['a', 'b'], baseCurrency: 'GBP' }
  assertEquals(positions(input).get('a'), -1)
  assertEquals(positions({ ...input, frozen: true }).get('a'), 0)
})

Deno.test('countWaiting: the rows are not written back and only waiting base-currency ones change', () => {
  const rows = [pay('a', 'b', 1), pay('a', 'b', 2, 'suggested'), pay('a', 'b', 3, 'marked_paid', { currency: 'EUR' })]
  assertEquals(countWaiting(rows, 'GBP').map((r) => r.status), ['confirmed', 'suggested', 'marked_paid'])
  assertEquals(rows.map((r) => r.status), ['marked_paid', 'suggested', 'marked_paid'])
  assertEquals(findDuplicatePayments([pay('a', 'b', 1), pay('a', 'b', 1)], 'GBP').length, 1)
})

/** A small seeded generator, so a failure can be run again. */
export function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
}

Deno.test('positions: 2,000 generated trips sum to zero, and receiving a waiting payment moves nobody', () => {
  const r = rng(115)
  const int = (k: number) => Math.floor(r() * k)
  for (let trip = 0; trip < 2000; trip++) {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, 2 + int(5))
    const expenses = Array.from({ length: int(4) }, (_, i) => {
      const shares = Object.fromEntries(ids.filter(() => r() < 0.7).map((id) => [id, (1 + int(5000)) / 100]))
      const total = Object.values(shares).reduce((s, v) => s + Math.round(v * 100), 0) / 100
      return expense(`e${i}`, ids[int(ids.length)], total, shares)
    }).filter((e) => e.amount > 0)
    const settlements = Array.from({ length: int(7) }, () => {
      const from = ids[int(ids.length)]
      const to = ids[(ids.indexOf(from) + 1 + int(ids.length - 1)) % ids.length]
      return pay(from, to, (1 + int(9000)) / 100, r() < 0.4 ? 'confirmed' : 'marked_paid', r() < 0.2 ? { receipt_disputed_at: null } : {})
    })
    const input = { expenses, settlements, participantIds: ids, baseCurrency: 'GBP' }
    const p = positions(input)
    assertEquals([...p.values()].reduce((s, v) => s + v, 0), 0, `trip ${trip} sums to zero`)
    if (findDuplicatePayments(settlements, 'GBP').length === 0) {
      const received = positions({ ...input, settlements: settlements.map((s) => ({ ...s, status: 'confirmed' })) })
      assertEquals([...received], [...p], `trip ${trip}: received changes nothing`)
    }
  }
})
