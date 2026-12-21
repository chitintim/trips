/**
 * Generates supabase/functions/_shared/money/ledgerParityCases.json: the ONE corpus the ledger rule is proven against by
 * vitest (src/lib/money/ledgerParity.test.ts), Deno (_shared/money/ledgerParity.test.ts) and pglite (92_ledger.mjs -> the SQL
 * trip_ledger_minor()). Inputs are hand-designed cases plus seeded random ones; the expected nets are produced by the edge copy of the
 * client maths and are then verified three times over (zero sum, the three suites). Regenerate with:
 *   npx -y deno run -A --no-lock --node-modules-dir=none scripts/ledger-compare/gen-parity-cases.ts
 * Amounts and rates are decimal TEXT on purpose (SQL numeric literals and exact JS parsing read them identically).
 */
import { computeBalances, withMoneyParticipants } from '../../supabase/functions/_shared/money/balances.ts'

type Any = any // deno-lint-ignore no-explicit-any

const U = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`
const E = (n: number) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, '0')}`
const L = (n: number) => `11111111-0000-4000-8000-${String(n).padStart(12, '0')}`

interface Plain { kind?: 'plain'; currency: string; amount: string; fx_rate: string | null; paid_by: number; splits: Array<[number, string]> }
interface Receipt { kind: 'receipt'; currency: string; amount: string; fx_rate: string | null; paid_by: number; lines: string[]; claims: Array<[number, number, string]> }
type Exp = Plain | Receipt
interface Pay { from: number; to: number; amount: string; currency?: string; status?: string }
interface Case { name: string; base: string; people: number; expenses: Exp[]; settlements?: Pay[]; carryovers?: Array<{ from: number; to: number; amount: string; currency?: string }> }

const equal = (ids: number[], total: number, exp: number): Array<[number, string]> => {
  // The editor's own equal split (largest remainder in own minor units), so the corpus uses realistic splits.
  const scale = 10 ** exp
  const t = Math.round(total * scale)
  const base = Math.floor(t / ids.length)
  const extra = t - base * ids.length
  return ids.map((u, i) => [u, ((base + (i < extra ? 1 : 0)) / scale).toFixed(exp)])
}

const cases: Case[] = []
const add = (c: Case) => cases.push(c)

// --- the reviewer's example and its relatives ---
add({ name: 'EUR 10.00 at 0.8333, GBP, three ways (BUG-MONEY-01)', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '10.00', fx_rate: '0.8333', paid_by: 1, splits: equal([1, 2, 3], 10, 2) }] })
add({ name: 'same currency, three ways, no rate', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '10.00', fx_rate: null, paid_by: 2, splits: equal([1, 2, 3], 10, 2) }] })
add({ name: 'EUR 100 at 0.86 four ways', base: 'GBP', people: 4, expenses: [{ currency: 'EUR', amount: '100.00', fx_rate: '0.86', paid_by: 1, splits: equal([1, 2, 3, 4], 100, 2) }] })
add({ name: 'EUR 546.00 at 0.8925 (the float/SQL rounding tie)', base: 'GBP', people: 2, expenses: [{ currency: 'EUR', amount: '546.00', fx_rate: '0.8925', paid_by: 1, splits: [[1, '273.00'], [2, '273.00']] }] })
add({ name: 'half-penny tie 1.005 GBP in EUR base', base: 'EUR', people: 2, expenses: [{ currency: 'EUR', amount: '1.005', fx_rate: null, paid_by: 1, splits: [[1, '0.50'], [2, '0.505']] }] })
add({ name: 'Japow-style: JPY villa into GBP, 8 people', base: 'GBP', people: 8, expenses: [{ currency: 'JPY', amount: '1925000', fx_rate: '0.004785', paid_by: 1, splits: equal([1, 2, 3, 4, 5, 6, 7, 8], 1925000, 0) }, { currency: 'JPY', amount: '33200', fx_rate: '0.0047849', paid_by: 3, splits: equal([1, 2, 3, 4, 5, 6, 7, 8], 33200, 0) }] })
add({ name: 'JPY base, EUR source, 7 people', base: 'JPY', people: 7, expenses: [{ currency: 'EUR', amount: '123.45', fx_rate: '163.2101', paid_by: 4, splits: equal([1, 2, 3, 4, 5, 6, 7], 123.45, 2) }, { currency: 'JPY', amount: '5000', fx_rate: null, paid_by: 2, splits: equal([1, 2, 3], 5000, 0) }] })
add({ name: 'KWD base (3 decimals), USD and GBP sources', base: 'KWD', people: 4, expenses: [{ currency: 'USD', amount: '37.45', fx_rate: '0.30713', paid_by: 1, splits: equal([1, 2, 3, 4], 37.45, 2) }, { currency: 'GBP', amount: '88.10', fx_rate: '0.38921', paid_by: 2, splits: equal([1, 2, 3], 88.1, 2) }, { currency: 'KWD', amount: '10.005', fx_rate: null, paid_by: 3, splits: equal([1, 2, 3, 4], 10.005, 3) }] })
add({ name: 'KWD source into GBP base, 3 ways', base: 'GBP', people: 3, expenses: [{ currency: 'KWD', amount: '12.345', fx_rate: '2.5712', paid_by: 3, splits: equal([1, 2, 3], 12.345, 3) }] })
add({ name: 'GBP base, JPY source and KWD source mixed, 5 people', base: 'GBP', people: 5, expenses: [{ currency: 'JPY', amount: '7777', fx_rate: '0.00518', paid_by: 5, splits: equal([1, 2, 3, 4, 5], 7777, 0) }, { currency: 'KWD', amount: '9.999', fx_rate: '2.5701', paid_by: 1, splits: equal([2, 3, 4], 9.999, 3) }, { currency: 'GBP', amount: '20.00', fx_rate: null, paid_by: 2, splits: equal([1, 2, 3, 4, 5], 20, 2) }] })
add({ name: '18-decimal live rate (frankfurter inverse)', base: 'GBP', people: 3, expenses: [{ currency: 'JPY', amount: '98765', fx_rate: '0.004615952732644018', paid_by: 2, splits: equal([1, 2, 3], 98765, 0) }] })
// --- uneven splits, custom weights, bad data ---
add({ name: 'custom weights 2:1:1 foreign', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '99.99', fx_rate: '0.8517', paid_by: 3, splits: [[1, '49.99'], [2, '25.00'], [3, '25.00']] }] })
add({ name: 'percent-style custom split foreign', base: 'GBP', people: 4, expenses: [{ currency: 'USD', amount: '250.00', fx_rate: '0.7931', paid_by: 1, splits: [[1, '100.00'], [2, '75.00'], [3, '50.00'], [4, '25.00']] }] })
add({ name: 'splits add up to LESS than the amount (live data, 26 expenses)', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '90.00', fx_rate: null, paid_by: 1, splits: [[1, '20.00'], [2, '30.00'], [3, '20.00']] }] })
add({ name: 'splits add up to MORE than the amount', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '30.00', fx_rate: '0.9', paid_by: 2, splits: [[1, '11.00'], [2, '11.00'], [3, '11.00']] }] })
add({ name: 'no splits at all (live data, 2 expenses): the payer carries it', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '45.50', fx_rate: null, paid_by: 2, splits: [] }, { currency: 'EUR', amount: '10.00', fx_rate: '0.85', paid_by: 3, splits: [] }] })
add({ name: 'one person with two split rows on the same expense', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '10.00', fx_rate: '0.8333', paid_by: 1, splits: [[1, '3.34'], [2, '1.00'], [2, '2.33'], [3, '3.33']] }] })
add({ name: 'payer not in the splits', base: 'GBP', people: 4, expenses: [{ currency: 'EUR', amount: '77.77', fx_rate: '0.8123', paid_by: 4, splits: equal([1, 2, 3], 77.77, 2) }] })
add({ name: 'ties go to the smaller user id: 1 unit over 3 equal weights', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '0.01', fx_rate: null, paid_by: 3, splits: [[1, '0.01'], [2, '0.01'], [3, '0.01']] }, { currency: 'GBP', amount: '0.02', fx_rate: null, paid_by: 3, splits: [[1, '0.01'], [2, '0.01'], [3, '0.01']] }] })
add({ name: 'a payer who owes nothing (settled expenses)', base: 'EUR', people: 3, expenses: [{ currency: 'EUR', amount: '30.00', fx_rate: null, paid_by: 1, splits: [[2, '15.00'], [3, '15.00']] }] })
add({ name: 'many small foreign expenses accumulate no drift', base: 'GBP', people: 6, expenses: Array.from({ length: 12 }, (_, i): Plain => ({ currency: 'EUR', amount: (7.13 + i * 3.17).toFixed(2), fx_rate: '0.8333', paid_by: (i % 6) + 1, splits: equal([1, 2, 3, 4, 5, 6], 7.13 + i * 3.17, 2) })) })
// --- missing rates ---
add({ name: 'one expense without a rate is left out and counted', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '30.00', fx_rate: null, paid_by: 1, splits: equal([1, 2, 3], 30, 2) }, { currency: 'GBP', amount: '12.00', fx_rate: null, paid_by: 2, splits: equal([1, 2, 3], 12, 2) }] })
// --- itemised receipts ---
add({ name: 'receipt fully claimed, foreign', base: 'GBP', people: 3, expenses: [{ kind: 'receipt', currency: 'EUR', amount: '60.00', fx_rate: '0.8333', paid_by: 1, lines: ['20.00', '20.00', '20.00'], claims: [[0, 1, '20.00'], [1, 2, '20.00'], [2, 3, '20.00']] }] })
add({ name: 'receipt half claimed: the rest is the payer (pending bucket)', base: 'GBP', people: 3, expenses: [{ kind: 'receipt', currency: 'EUR', amount: '60.00', fx_rate: '0.8333', paid_by: 1, lines: ['20.00', '20.00', '20.00'], claims: [[0, 2, '20.00']] }] })
add({ name: 'receipt with nothing claimed', base: 'GBP', people: 3, expenses: [{ kind: 'receipt', currency: 'EUR', amount: '45.00', fx_rate: '0.91', paid_by: 2, lines: ['15.00', '30.00'], claims: [] }] })
add({ name: 'receipt over-claimed gives a negative pending', base: 'GBP', people: 3, expenses: [{ kind: 'receipt', currency: 'GBP', amount: '30.00', fx_rate: null, paid_by: 1, lines: ['15.00', '15.00'], claims: [[0, 2, '15.00'], [0, 3, '15.00'], [1, 3, '15.00']] }] })
add({ name: 'receipt claims rounded one by one (JPY base)', base: 'JPY', people: 4, expenses: [{ kind: 'receipt', currency: 'EUR', amount: '90.00', fx_rate: '163.2101', paid_by: 1, lines: ['30.00', '30.00', '30.00'], claims: [[0, 2, '10.00'], [0, 3, '10.00'], [0, 4, '10.00'], [1, 2, '30.00'], [2, 3, '15.00'], [2, 4, '15.00']] }] })
add({ name: 'receipt and plain expense in the same trip, KWD base', base: 'KWD', people: 3, expenses: [{ kind: 'receipt', currency: 'EUR', amount: '48.00', fx_rate: '0.33345', paid_by: 2, lines: ['24.00', '24.00'], claims: [[0, 1, '24.00'], [1, 3, '12.00'], [1, 2, '12.00']] }, { currency: 'EUR', amount: '33.33', fx_rate: '0.33345', paid_by: 1, splits: equal([1, 2, 3], 33.33, 2) }] })
// --- settlements and carryovers ---
add({ name: 'confirmed, marked-paid and suggested payments', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '10.00', fx_rate: '0.8333', paid_by: 1, splits: equal([1, 2, 3], 10, 2) }], settlements: [{ from: 2, to: 1, amount: '2.77', status: 'confirmed' }, { from: 3, to: 1, amount: '2.77', status: 'marked_paid' }, { from: 3, to: 2, amount: '1.00', status: 'suggested' }] })
add({ name: 'after both pay back the balances are exactly zero', base: 'GBP', people: 3, expenses: [{ currency: 'EUR', amount: '10.00', fx_rate: '0.8333', paid_by: 1, splits: equal([1, 2, 3], 10, 2) }], settlements: [{ from: 2, to: 1, amount: '2.78', status: 'confirmed' }, { from: 3, to: 1, amount: '2.77', status: 'confirmed' }] })
add({ name: 'a payment in another currency is ignored (BUG-MONEY-18)', base: 'GBP', people: 2, expenses: [{ currency: 'GBP', amount: '100.00', fx_rate: null, paid_by: 1, splits: [[1, '50.00'], [2, '50.00']] }], settlements: [{ from: 2, to: 1, amount: '5000', currency: 'JPY', status: 'confirmed' }, { from: 2, to: 1, amount: '10.00', status: 'confirmed' }] })
add({ name: 'one confirmed payment in the base currency', base: 'GBP', people: 2, expenses: [{ currency: 'GBP', amount: '20.00', fx_rate: null, paid_by: 1, splits: [[1, '10.00'], [2, '10.00']] }], settlements: [{ from: 2, to: 1, amount: '4.00', status: 'confirmed' }] })
add({ name: 'carryover in the base currency', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '30.00', fx_rate: null, paid_by: 1, splits: equal([1, 2, 3], 30, 2) }], carryovers: [{ from: 2, to: 3, amount: '12.34' }] })
add({ name: 'carryover in another currency is excluded', base: 'GBP', people: 3, expenses: [{ currency: 'GBP', amount: '30.00', fx_rate: null, paid_by: 1, splits: equal([1, 2, 3], 30, 2) }], carryovers: [{ from: 2, to: 3, amount: '1200', currency: 'JPY' }, { from: 3, to: 1, amount: '5.55' }] })
add({ name: 'KWD base with a 3-decimal payment and carryover', base: 'KWD', people: 3, expenses: [{ currency: 'KWD', amount: '10.000', fx_rate: null, paid_by: 1, splits: equal([1, 2, 3], 10, 3) }], settlements: [{ from: 2, to: 1, amount: '3.333', status: 'confirmed' }], carryovers: [{ from: 3, to: 2, amount: '0.005', currency: 'KWD' }] })
add({ name: 'JPY base payments', base: 'JPY', people: 3, expenses: [{ currency: 'JPY', amount: '10000', fx_rate: null, paid_by: 1, splits: equal([1, 2, 3], 10000, 0) }], settlements: [{ from: 2, to: 1, amount: '3333', status: 'confirmed' }] })

// --- seeded random trips ---
let seed = 20261221
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)]
const BASES = ['GBP', 'EUR', 'JPY', 'KWD', 'USD']
const SRC = ['GBP', 'EUR', 'JPY', 'KWD', 'USD', 'THB', 'BHD']
const RATE: Record<string, number> = { GBP: 1, EUR: 0.85, JPY: 0.0052, KWD: 2.6, USD: 0.79, THB: 0.0225, BHD: 2.1 }
const EXP: Record<string, number> = { JPY: 0, KWD: 3, BHD: 3 }
for (let n = 0; n < 24; n++) {
  const base = pick(BASES)
  const people = 3 + Math.floor(rnd() * 5)
  const all = Array.from({ length: people }, (_, i) => i + 1)
  const expenses: Exp[] = []
  for (let k = 0; k < 2 + Math.floor(rnd() * 5); k++) {
    const currency = rnd() < 0.2 ? base : pick(SRC)
    const exp = EXP[currency] ?? 2
    const amountMinor = 100 + Math.floor(rnd() * 400000)
    const amount = (amountMinor / 10 ** exp).toFixed(exp)
    const baseExp = EXP[base] ?? 2
    const rate = currency === base ? null : ((RATE[currency] / RATE[base]) * (0.97 + rnd() * 0.06)).toPrecision(5 + Math.floor(rnd() * 4))
    void baseExp
    const members = all.filter(() => rnd() < 0.8)
    if (members.length === 0) members.push(1)
    const paid_by = pick(all)
    if (rnd() < 0.2) {
      const lineCount = 2 + Math.floor(rnd() * 3)
      const lineMinor = Array.from({ length: lineCount }, () => 0)
      let rest = amountMinor
      for (let i = 0; i < lineCount; i++) { const v = i === lineCount - 1 ? rest : Math.floor(rest * (0.2 + rnd() * 0.5)); lineMinor[i] = v; rest -= v }
      const claims: Array<[number, number, string]> = []
      lineMinor.forEach((v, i) => { if (rnd() < 0.8) { const who = members.filter(() => rnd() < 0.6); for (const u of (who.length ? who : [members[0]])) claims.push([i, u, (Math.round(v / Math.max(1, who.length || 1)) / 10 ** exp).toFixed(exp)]) } })
      expenses.push({ kind: 'receipt', currency, amount, fx_rate: rate, paid_by, lines: lineMinor.map((v) => (v / 10 ** exp).toFixed(exp)), claims })
    } else {
      const weights = members.map(() => 1 + Math.floor(rnd() * 4))
      const wsum = weights.reduce((a, b) => a + b, 0)
      let left = amountMinor
      const splits: Array<[number, string]> = members.map((u, i) => { const v = i === members.length - 1 ? left : Math.floor((amountMinor * weights[i]) / wsum); left -= v; return [u, (v / 10 ** exp).toFixed(exp)] })
      expenses.push({ currency, amount, fx_rate: rate, paid_by, splits })
    }
  }
  add({ name: `random trip ${n + 1} (${base}, ${people} people)`, base, people, expenses })
}

function build(c: Case) {
  const people = Array.from({ length: c.people }, (_, i) => U(i + 1))
  const expenses = c.expenses.map((e, i) => {
    const id = E(i + 1)
    const common: Any = { id, description: `expense ${i + 1}`, amount: e.amount, currency: e.currency, fx_rate: e.fx_rate, paid_by: U(e.paid_by) }
    if (e.kind === 'receipt') {
      return { ...common, itemised: { lines: e.lines.map((t, k) => ({ id: L(i * 100 + k + 1), total: t })), claims: e.claims.map(([line, user, a]) => ({ line_id: L(i * 100 + line + 1), user_id: U(user), amount_owed: a })) } }
    }
    return { ...common, splits: e.splits.map(([u, a]) => ({ user_id: U(u), amount: a })) }
  })
  const settlements = (c.settlements ?? []).map((s) => ({ from: U(s.from), to: U(s.to), amount: s.amount, currency: s.currency ?? c.base, status: s.status ?? 'confirmed' }))
  const carryovers = (c.carryovers ?? []).map((k) => ({ from: U(k.from), to: U(k.to), amount: k.amount, currency: k.currency ?? c.base }))
  return { name: c.name, base: c.base, people, expenses, settlements, carryovers }
}

/** The client/edge maths over a fixture case (also what the tests call): numbers are the decimal text read back as JS numbers. */
export function expectedFor(f: ReturnType<typeof build>) {
  const exps: Any[] = f.expenses.map((e: Any) => {
    const itemised = !!e.itemised
    return {
      id: e.id, description: e.description, amount: Number(e.amount), currency: e.currency, fx_rate: e.fx_rate == null ? null : Number(e.fx_rate), paid_by: e.paid_by, payment_date: '2026-08-01',
      ai_parsed: itemised, status: itemised ? 'pending_allocation' : null,
      splits: (e.splits ?? []).map((s: Any) => ({ user_id: s.user_id, amount: Number(s.amount) })),
      line_items: itemised ? e.itemised.lines.map((l: Any, i: number) => ({ id: l.id, expense_id: e.id, line_number: i + 1, name_original: 'x', name_english: null, quantity: 1, unit_price: Number(l.total), subtotal: Number(l.total), total_amount: Number(l.total) })) : [],
      claims: itemised ? e.itemised.claims.map((c: Any) => ({ expense_id: e.id, line_item_id: c.line_id, user_id: c.user_id, quantity_claimed: 1, amount_owed: Number(c.amount_owed) })) : [],
      allocation_link: null,
    }
  })
  const sets: Any[] = f.settlements.map((s: Any, i: number) => ({ id: `s${i}`, trip_id: 't', from_user_id: s.from, to_user_id: s.to, amount: Number(s.amount), currency: s.currency, status: s.status, created_by: s.from, settled_at: '', created_at: '', notes: null, payment_method: null }))
  const cos: Any[] = f.carryovers.map((k: Any, i: number) => ({ id: `c${i}`, trip_id: 't', from_user_id: k.from, to_user_id: k.to, amount: Number(k.amount), currency: k.currency, created_by: k.from, created_at: '', source_trip_id: 's' }))
  const ids = withMoneyParticipants(f.people, exps, sets, f.base, cos)
  const r = computeBalances(exps, sets, ids, f.base, cos)
  const net: Record<string, number> = {}
  for (const b of r.balances) net[b.userId] = b.netBalanceMinor
  return { net, groupTotalMinor: r.groupTotalMinor, missingRateExpenseIds: r.expensesMissingRate, sum: r.balances.reduce((a, b) => a + b.netBalanceMinor, 0) }
}

const out = cases.map((c) => {
  const f = build(c)
  const x = expectedFor(f)
  if (x.sum !== 0) throw new Error(`case "${c.name}" does not sum to zero: ${x.sum}`)
  return { ...f, expected: { net: x.net, groupTotalMinor: x.groupTotalMinor, missingRateExpenseIds: x.missingRateExpenseIds } }
})
const path = new URL('../../supabase/functions/_shared/money/ledgerParityCases.json', import.meta.url)
await Deno.writeTextFile(path, JSON.stringify({ _comment: 'Generated by scripts/ledger-compare/gen-parity-cases.ts. Amounts and rates are decimal TEXT. Run by vitest, Deno and pglite (92_ledger.mjs). Do not hand-edit.', cases: out }, null, 1) + '\n')
console.log(`wrote ${out.length} cases`)
