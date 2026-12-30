/**
 * On hold with two or more look-alike questions open at once (review 181 ruling 4), on the server's copy: the fixed cases of onHoldCases.json (the
 * app reads the same file, src/lib/money/onHold.test.ts), and generated trips against a brute force that adds the whole trip up again for every
 * combination of answers.
 *
 * Run: npx -y deno test --no-lock --allow-read --node-modules-dir=none supabase/functions/_shared/money/onHold.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import cases from './onHoldCases.json' with { type: 'json' }
import { payGate } from './payGate.ts'
import { minimizeTransactions } from './fewestPayments.ts'
import { findDuplicatePayments, holdingGroup, positions, type PositionInput } from './position.ts'
import type { ExpenseWithDetails, Settlement } from './balanceTypes.ts'

const expense = (id: string, paidBy: string, shares: Record<string, number>): ExpenseWithDetails => ({
  id, description: id, amount: Object.values(shares).reduce((s, v) => s + v, 0), currency: 'GBP', fx_rate: null, paid_by: paidBy, payment_date: '2027-03-02', ai_parsed: false, status: null,
  splits: Object.entries(shares).map(([user_id, amount]) => ({ user_id, amount })), line_items: [], claims: [], allocation_link: null,
})
const row = (id: string, from: string, to: string, amount: number, status: string, created_at: string): Settlement => ({
  id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_by: from, settled_at: created_at, created_at, notes: null, payment_method: null,
})
const at = (day: number, i: number) => `2027-03-${String(day).padStart(2, '0')}T00:${String(i).padStart(2, '0')}:00.000Z`

type Case = { name: string; frozen?: boolean; listed?: (string | number)[][]; expenses: (string | number)[][]; payments: (string | number)[][]; expect: Record<string, string> }

const inputOf = ({ expenses, payments, listed = [], frozen = false }: Case): PositionInput => ({
  participantIds: cases.people,
  baseCurrency: 'GBP',
  frozen,
  expenses: (expenses as [string, string, number][]).map(([payer, debtor, amount], i) => expense(`e${i}`, payer, { [debtor]: amount })),
  settlements: [
    ...(payments as [string, string, number, number, number?][]).flatMap(([from, to, amount, n, confirmed = 0], g) =>
      Array.from({ length: n }, (_, i) => row(`p${g}-${i}`, from, to, amount, i < confirmed ? 'confirmed' : 'marked_paid', at(8, i)))
    ),
    ...(listed as [string, string, number][]).map(([from, to, amount], i) => row(`l${i}`, from, to, amount, 'suggested', at(9, 0))),
  ],
})

Deno.test('on hold: the fixed cases', () => {
  for (const c of cases.cases as unknown as Case[]) {
    for (const [me, want] of Object.entries(c.expect)) {
      const gate = payGate(inputOf(c), me)
      const said = gate.kind === 'onHold' ? 'hold' : gate.kind === 'pay' ? `pay ${gate.rows.map((r) => `${r.to}:${r.minor}`).sort().join(' ')}` : gate.kind
      assertEquals(said, want, `${c.name}: ${me}`)
    }
  }
})

function rng(seed: number) {
  let s = seed
  return (n: number) => {
    s = (s * 48271) % 2147483647
    return s % n
  }
}

/** A trip of five with two or three sets of payments that look the same. */
function make(seed: number): PositionInput {
  const r = rng(seed)
  const ids = cases.people
  const expenses = Array.from({ length: 1 + r(4) }, (_, i) => {
    const payer = ids[r(5)]!
    const share = 10 * (1 + r(20))
    const others = ids.filter((id) => id !== payer && r(2) === 0)
    const among = others.length ? others : [ids[(ids.indexOf(payer) + 1) % 5]!]
    return expense(`e${i}`, payer, Object.fromEntries(among.map((id) => [id, share])))
  })
  const settlements = Array.from({ length: 2 + r(2) }, (_, g) => {
    const from = ids[r(5)]!
    const to = ids[(ids.indexOf(from) + 1 + r(4)) % 5]!
    const amount = 5 * (1 + r(20))
    return Array.from({ length: 2 + r(2) }, (_, i) => row(`g${g}-${i}`, from, to, amount, i === 0 && r(4) === 0 ? 'confirmed' : 'marked_paid', at(8 + 2 * g, i)))
  }).flat()
  return { expenses, settlements, participantIds: ids, baseCurrency: 'GBP' }
}

/** Each person's rows, "to:minor", with these payments. */
function rowsWith(input: PositionInput, settlements: Settlement[]): Map<string, string> {
  const stands = [...positions({ ...input, settlements })].map(([userId, netBalance]) => ({ userId, name: userId, netBalance }))
  const list = minimizeTransactions(stands, 1)
  return new Map(cases.people.map((id) => [id, list.filter((t) => t.from === id).map((t) => `${t.to}:${t.amount}`).sort().join(' ')]))
}

/** Every combination of answers, each written out as the payments it would leave: for each person, the fewest questions that change their rows. */
function brute(input: PositionInput) {
  const open = findDuplicatePayments(input.settlements, 'GBP').filter((g) => g.rows.some((r) => r.status === 'marked_paid'))
  let answers: Array<{ moved: string[]; settlements: Settlement[] }> = [{ moved: [], settlements: input.settlements }]
  for (const g of open) {
    const waiting = g.rows.filter((r) => r.status === 'marked_paid').map((r) => r.id)
    const confirmed = g.rows.length - waiting.length
    answers = answers.flatMap((a) => {
      const out = [a]
      for (let count = Math.max(1, confirmed) + 1; count <= g.rows.length; count++) {
        const arrived = new Set(waiting.slice(0, count - confirmed))
        out.push({ moved: [...a.moved, g.key], settlements: a.settlements.flatMap((s) => (!waiting.includes(s.id) ? [s] : arrived.has(s.id) ? [{ ...s, status: 'confirmed' }] : [])) })
      }
      return out
    })
  }
  const now = rowsWith(input, input.settlements)
  const changing = new Map<string, string[][]>()
  for (const a of answers) {
    const then = rowsWith(input, a.settlements)
    for (const id of cases.people) if (then.get(id) !== now.get(id)) changing.set(id, [...(changing.get(id) ?? []), a.moved])
  }
  return { open: open.length, now, changing }
}

Deno.test('on hold: 2,000 generated trips with two or three questions open match the brute force', () => {
  const seen = { cases: 0, mismatches: 0, held: 0, together: 0, two: 0, three: 0 }
  for (let seed = 1; seed <= 2000; seed++) {
    const input = make(seed)
    const { open, now, changing } = brute(input)
    if (open === 2) seen.two++
    if (open === 3) seen.three++
    for (const me of cases.people) {
      const group = holdingGroup(input, me)
      const combos = changing.get(me) ?? []
      seen.cases++
      if (!!group !== combos.length > 0) seen.mismatches++
      if (!group || combos.length === 0) continue
      seen.held++
      const fewest = Math.min(...combos.map((m) => m.length))
      if (fewest > 1 && now.get(me)) seen.together++
      // the question named is in one of the smallest combinations that change their rows
      assert(combos.some((m) => m.length === fewest && m.includes(group.key)), `seed ${seed}, ${me}`)
    }
  }
  console.log(JSON.stringify(seen))
  assertEquals(seen.mismatches, 0)
  assert(seen.two > 500 && seen.three > 500, 'two and three open questions are both well covered')
  assert(seen.together > 30, 'the run holds cases only a combination finds')
})
