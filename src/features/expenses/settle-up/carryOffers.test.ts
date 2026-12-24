/**
 * Money offered from other trips (review 143 item 8, 140 fault B1). Chains of 2 to 4 finished trips with 3 to 6 people, each settled by fewest
 * payments or by everyone paying back, partly or wholly, some payments waiting, some debts carried on and then paid there. After every step the
 * five rules of 145-prompts/Z0 B7 are checked for every person on every trip.
 */
import { describe, expect, it } from 'vitest'
import { carryOffers } from './carryOffers'
import { computeRemainingSuggestions } from './settleUpLogic'
import { buildSettleUpPeople } from './settleUpPeople'
import { carriedOutAsLines } from '../../../lib/money/carried'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { positions } from '../../../lib/money/position'
import { random } from '../../../lib/cost/positionLedger.testkit'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'

const CHAINS = 2000
const PEOPLE = ['a', 'b', 'c', 'd', 'e', 'f']

interface Trip { id: string; ids: string[]; expenses: ExpenseWithDetails[]; settlements: Settlement[]; frozen: boolean; fewest: boolean }
interface World { currency: string; trips: Trip[]; carried: SettlementCarryover[]; trims: boolean; log: string[] }

const at = (hours: number) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000).toISOString()

/** The lines a trip reads: brought into it, and carried out of it turned round. */
const linesOf = (w: World, t: Trip): SettlementCarryover[] => [
  ...w.carried.filter((c) => c.trip_id === t.id),
  ...carriedOutAsLines(t.id, w.carried, w.trips.map((x) => ({ id: x.id, base_currency: w.currency })), t.ids),
]
const stand = (w: World, t: Trip) => positions({ expenses: t.expenses, settlements: t.settlements, participantIds: t.ids, baseCurrency: w.currency, carryovers: linesOf(w, t), frozen: t.frozen })
const offers = (w: World, t: Trip, me: string) =>
  carryOffers({ expenses: t.expenses, settlements: t.settlements, carryovers: linesOf(w, t), participantIds: t.ids, baseCurrency: w.currency, frozen: t.frozen }, me)

/** Who pays whom on a trip now, as its own Settle up lists it. */
function list(w: World, t: Trip) {
  const all = t.ids.map((id) => ({ user_id: id, user: { id, full_name: id } }))
  const carryovers = linesOf(w, t)
  const people = buildSettleUpPeople({ expenses: t.expenses, settlements: t.settlements, carryovers, baseCurrency: w.currency, active: all, all })
  return computeRemainingSuggestions(t.expenses, t.settlements, people, w.currency, t.fewest, carryovers)
}

function makeWorld(seed: number, currency: string): World {
  const pick = random(seed * 7919 + currency.charCodeAt(0))
  const major = (m: number) => fromMinorUnits(m, currency)
  const everyone = PEOPLE.slice(0, 3 + pick(4))
  const trips: Trip[] = Array.from({ length: 2 + pick(3) }, (_, i) => {
    const some = everyone.filter(() => pick(4) > 0)
    const ids = some.length >= 3 ? some : everyone
    const expenses = Array.from({ length: 1 + pick(5) }, (_, n) => {
      const who = ids.filter(() => pick(3) > 0)
      const split = who.length ? who : [ids[0]!]
      const each = split.map(() => (pick(12) === 0 ? 1 : 1 + pick(6000)))
      return {
        id: `e${i}-${n}`, trip_id: `t${i}`, paid_by: ids[pick(ids.length)], amount: major(each.reduce((a, b) => a + b, 0)), currency, fx_rate: null, ai_parsed: false, status: null,
        description: 'x', line_items: [], claims: [], payment_date: '2026-01-01', splits: split.map((u, k) => ({ user_id: u, amount: major(each[k]!), split_type: 'custom' })),
      } as unknown as ExpenseWithDetails
    })
    return { id: `t${i}`, ids, expenses, settlements: [] as Settlement[], frozen: pick(2) === 0, fewest: pick(2) === 0 }
  })
  const w: World = { currency, trips, carried: [], trims: pick(2) === 0, log: [] }
  for (const t of trips) if (t.frozen) t.settlements = list(w, t).map((x, k) => payment(w, t, `f${k}`, x.from, x.to, toMinorUnits(x.amount, currency), 'suggested', 0))
  return w
}

function payment(w: World, t: Trip, id: string, from: string, to: string, minor: number, status: string, step: number, disputed = false): Settlement {
  // days apart: two equal payments are two payments
  return { id: `${t.id}-${id}`, trip_id: t.id, from_user_id: from, to_user_id: to, amount: fromMinorUnits(minor, w.currency), currency: w.currency, status, created_at: at(step * 72), settled_at: null, receipt_disputed_at: disputed ? at(step * 72 + 1) : null, notes: null } as unknown as Settlement
}

/** The arithmetic of the database's trim_carried_proposals: a frozen trip's listed payments stop asking for what has left. */
function trim(w: World, t: Trip, line: SettlementCarryover) {
  const standing = new Map(positions({ expenses: t.expenses, settlements: t.settlements, participantIds: t.ids, baseCurrency: w.currency, carryovers: linesOf(w, t) }))
  const pair = (s: Settlement) => Number(s.from_user_id === line.from_user_id && s.to_user_id === line.to_user_id)
  const rows = t.settlements.filter((s) => s.status === 'suggested').sort((a, b) => pair(a) - pair(b) || a.amount - b.amount || a.id.localeCompare(b.id))
  for (const r of rows) {
    const minor = toMinorUnits(r.amount, w.currency)
    const pay = Math.max(0, Math.min(minor, -(standing.get(r.from_user_id) ?? 0), standing.get(r.to_user_id) ?? 0))
    standing.set(r.from_user_id, (standing.get(r.from_user_id) ?? 0) + pay)
    standing.set(r.to_user_id, (standing.get(r.to_user_id) ?? 0) - pay)
    if (![r.from_user_id, r.to_user_id].some((u) => u === line.from_user_id || u === line.to_user_id)) continue
    if (pay <= 1) t.settlements = t.settlements.filter((s) => s.id !== r.id)
    else if (pay < minor) t.settlements = t.settlements.map((s) => (s.id === r.id ? { ...s, amount: fromMinorUnits(pay, w.currency) } : s))
  }
}

const why = (w: World, seed: number) => `seed ${seed} ${w.currency}: ${w.log.join(', ')}`

function check(w: World, seed: number) {
  for (const t of w.trips) {
    const where = stand(w, t)
    for (const me of t.ids) {
      const mine = where.get(me) ?? 0
      const offered = [...offers(w, t, me)]
      // (1) nobody square on a trip is in an offer from it
      if (mine === 0) expect(offered, `${why(w, seed)}: square ${me} on ${t.id} is offered`).toEqual([])
      let sum = 0
      for (const [other, minor] of offered) {
        expect(Number.isInteger(minor) && minor !== 0, why(w, seed)).toBe(true)
        expect(where.get(other) ?? 0, `${why(w, seed)}: square ${other} on ${t.id} is offered to ${me}`).not.toBe(0)
        expect(Math.sign(minor), `${why(w, seed)}: ${me} offered the wrong way round on ${t.id}`).toBe(Math.sign(mine))
        expect(offers(w, t, other).get(me), `${why(w, seed)}: ${other} does not see what ${me} does`).toBe(-minor)
        // (5) nothing carried is offered again (the database holds one line per source trip and direction)
        const [from, to] = minor > 0 ? [other, me] : [me, other]
        expect(w.carried.some((c) => c.source_trip_id === t.id && c.from_user_id === from && c.to_user_id === to), `${why(w, seed)}: ${from} to ${to} on ${t.id} offered again`).toBe(false)
        sum += minor
      }
      // (2) no more than their position there
      expect(Math.abs(sum), `${why(w, seed)}: ${me} is offered more than they stand at on ${t.id}`).toBeLessThanOrEqual(Math.abs(mine))
    }
  }
}

const overall = (w: World, who: string) => w.trips.reduce((s, t) => s + (stand(w, t).get(who) ?? 0), 0)

/** Takes what `me` is offered for `other` on trip `i` into trip `j`. */
function take(w: World, seed: number, t: Trip, to: Trip, me: string, other: string, minor: number, step: number) {
  const [from, payee] = minor > 0 ? [other, me] : [me, other]
  const amount = Math.abs(minor)
  const before = { from: stand(w, t).get(from) ?? 0, payee: stand(w, t).get(payee) ?? 0, there: stand(w, to).get(from) ?? 0, all: t.ids.map((u) => overall(w, u)) }
  const line = { id: `c${w.carried.length}`, trip_id: to.id, source_trip_id: t.id, from_user_id: from, to_user_id: payee, amount: fromMinorUnits(amount, w.currency), currency: w.currency, created_by: me, created_at: at(step * 72) } as unknown as SettlementCarryover
  w.carried.push(line)
  if (t.frozen && w.trims) trim(w, t, line)
  w.log.push(`carry ${amount} ${from}>${payee} ${t.id}>${to.id}`)
  // (3) exactly that amount moves, and nobody's total changes. A frozen trip may settle an old penny as it goes.
  const slack = t.frozen || to.frozen ? 2 : 0
  expect(Math.abs((stand(w, t).get(from) ?? 0) - before.from - amount), why(w, seed)).toBeLessThanOrEqual(slack)
  expect(Math.abs((stand(w, t).get(payee) ?? 0) - before.payee + amount), why(w, seed)).toBeLessThanOrEqual(slack)
  expect(Math.abs((stand(w, to).get(from) ?? 0) - before.there + amount), why(w, seed)).toBeLessThanOrEqual(slack)
  t.ids.forEach((u, k) => expect(Math.abs(overall(w, u) - before.all[k]!), why(w, seed)).toBeLessThanOrEqual(slack))
  // (4) no offer is left between them
  expect(offers(w, t, me).get(other), `${why(w, seed)}: still offered after being taken`).toBeUndefined()
}

function run(seed: number, currency: string) {
  const w = makeWorld(seed, currency)
  const pick = random(seed * 104729 + 17)
  check(w, seed)
  let taken = 0
  for (let step = 1; step <= 8; step++) {
    const i = pick(w.trips.length)
    const t = w.trips[i]!
    // the two trips carry a line between people who are on both
    if (pick(2) === 0) {
      const to = w.trips[(i + 1 + pick(w.trips.length - 1)) % w.trips.length]!
      const open = t.ids.flatMap((me) => (to.ids.includes(me) ? [...offers(w, t, me)].filter(([o]) => to.ids.includes(o)).map(([o, m]) => [me, o, m] as const) : []))
      if (open.length) {
        const [me, other, minor] = open[pick(open.length)]!
        take(w, seed, t, to, me, other, minor, step)
        taken++
      }
    } else {
      // pay some of what the trip's Settle up lists, or all of it
      const rows = t.frozen ? t.settlements.filter((s) => s.status === 'suggested').map((s) => ({ from: s.from_user_id, to: s.to_user_id, amount: s.amount, id: s.id })) : list(w, t).map((x) => ({ ...x, id: '' }))
      const some = pick(3) === 0 ? rows : rows.slice(0, 1 + pick(2))
      some.forEach((x, k) => {
        const full = toMinorUnits(x.amount, w.currency)
        const paid = pick(3) === 0 ? 1 + pick(full) : full
        const status = pick(3) === 0 ? 'marked_paid' : 'confirmed'
        if (x.id && paid === full) t.settlements = t.settlements.filter((s) => s.id !== x.id)
        t.settlements.push(payment(w, t, `p${step}-${k}`, x.from, x.to, paid, status, step, status === 'marked_paid' && pick(4) === 0))
        w.log.push(`${status} ${paid} ${x.from}>${x.to} ${t.id}`)
      })
    }
    check(w, seed)
  }
  return taken
}

describe.each(['GBP', 'JPY'])('money from other trips in %s', (currency) => {
  it(`never offers what is square, more than is owed, or the same money twice, over ${CHAINS} chains`, () => {
    let taken = 0
    for (let seed = 1; seed <= CHAINS; seed++) taken += run(seed, currency)
    expect(taken).toBeGreaterThan(CHAINS)
  }, 240_000)
})

describe('carryOffers', () => {
  const trip = (settlements: Settlement[] = []) => ({
    expenses: [{ id: 'e', trip_id: 't', paid_by: 'ann', amount: 30, currency: 'GBP', fx_rate: null, ai_parsed: false, status: null, line_items: [], claims: [], splits: ['ann', 'ben', 'cat'].map((u) => ({ user_id: u, amount: 10 })) } as unknown as ExpenseWithDetails],
    settlements,
    carryovers: [],
    participantIds: ['ann', 'ben', 'cat'],
    baseCurrency: 'GBP',
    frozen: false,
  })
  const paid = (id: string, from: string, to: string, amount: number, hours: number, status = 'marked_paid') =>
    ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at(hours), receipt_disputed_at: null }) as unknown as Settlement
  it('offers the trip\'s own who-pays-whom, above nothing when they owe me', () => {
    expect([...carryOffers(trip(), 'ann')].sort()).toEqual([['ben', 1000], ['cat', 1000]])
    expect([...carryOffers(trip(), 'ben')]).toEqual([['ann', -1000]])
  })
  it('counts a waiting payment already', () => {
    expect([...carryOffers(trip([paid('p', 'ben', 'ann', 10, 0)]), 'ann')]).toEqual([['cat', 1000]])
  })
  it('offers nothing between two people while either is in an unresolved look-alike pair', () => {
    expect([...carryOffers(trip([paid('p', 'ben', 'ann', 2, 0), paid('q', 'ben', 'ann', 2, 1)]), 'ann')]).toEqual([])
    expect([...carryOffers(trip([paid('p', 'ben', 'ann', 2, 0), paid('q', 'ben', 'ann', 2, 1)]), 'cat')]).toEqual([])
  })
})
