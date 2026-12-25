/**
 * Equal sums: the list the app shows before a freeze is the list the database holds after it, row for row. The database has no fewest-payments
 * code of its own (freeze_settlements stores the rows it is sent, after checking that they settle its ledger); this holds it to that over trips built so
 * that several people are owed, and several owe, exactly the same, and then carries a balance out of each and checks what the app said would happen.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { carryOffers, listAfterCarry, type CarrySource } from '../../../src/features/expenses/settle-up/carryOffers'
import { computeRemainingSuggestions, buildSnapshot } from '../../../src/features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../../src/features/expenses/settle-up/settleUpPeople'
import { buildFreezeSuggestions, knownPaidIds } from '../../../src/features/expenses/settle-up/settlementFreeze'
import { fromMinorUnits, toMinorUnits } from '../../../src/lib/money/minorUnits'
import { moneyOf } from './live'
import { ANNA, BEN, CAT, DAN, ORG, buildWorld, iso, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)
const PEOPLE = [ORG, ANNA, BEN, CAT, DAN]
let seed = 9001
const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
const shuffled = <T,>(a: T[]) => { const out = [...a]; for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j]!, out[i]!] } return out }

type Base = 'GBP' | 'JPY' | 'EUR'
const RATE: Record<Base, [string, number]> = { GBP: ['EUR', 0.857143], JPY: ['EUR', 163.377], EUR: ['GBP', 1.166667] }

/** Each creditor pays the same bill (or the same two bills) for the same debtors, so both sides tie exactly. */
async function tiedTrip(base: Base) {
  const trip = await seedTrip([ANNA, BEN, CAT, DAN], { status: 'trip_completed', start: -20, end: -15, currency: base })
  const unit = base === 'JPY' ? 1 : 100
  const order = shuffled(PEOPLE)
  const creditors = order.slice(0, 1 + rnd(3))
  const debtors = order.slice(creditors.length, creditors.length + 1 + rnd(order.length - creditors.length))
  const share = 1 + rnd(base === 'JPY' ? 5000 : 20000)
  const foreign = rnd(3) === 0
  const bill = async (payer: string, among: string[], each: number, currency: string, rate: number | null) => {
    const id = uuid()
    const per = currency === 'JPY' ? 1 : 100
    // now and then one unit more than divides, so that the parts differ by a penny
    const odd = rnd(5) === 0 ? 1 : 0
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, fx_rate, description, payment_date) values ($1,$2,$3,$4,$5,$6,'r',$7)`, [id, trip, payer, (each * among.length + odd) / per, currency, rate, iso(-16)])
    for (const [j, u] of among.entries()) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, u, (each + (j === 0 ? odd : 0)) / per])
  }
  // debtors listed in a different order on each bill
  for (const c of shuffled(creditors)) await bill(c, shuffled(debtors), share, base, null)
  if (foreign) {
    const [currency, rate] = RATE[base]
    const each = 1 + rnd(9000)
    for (const c of shuffled(creditors)) await bill(c, debtors, each, currency, rate)
  }
  // sometimes the same payment from each debtor, sent or confirmed
  if (rnd(4) === 0) {
    const status = rnd(2) ? 'confirmed' : 'marked_paid'
    for (const d of debtors) await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,$4,$5,$6,now(),$2)`, [trip, d, creditors[0], Math.ceil(share / 3) / unit, base, status])
  }
  return trip
}

async function sums(trip: string, base: Base, frozen: boolean): Promise<CarrySource> {
  const { expenses, settlements, carryovers } = await moneyOf(trip)
  return { expenses, settlements, carryovers: carryovers.map((c) => ({ ...c, amount: Number(c.amount) })), participantIds: PEOPLE, baseCurrency: base, frozen }
}

const listedRows = async (trip: string, base: Base) =>
  (await sb.admin<{ from_user_id: string; to_user_id: string; amount: string }>(`select from_user_id, to_user_id, amount from public.settlements where trip_id = $1 and status = 'suggested'`, [trip]))
    .map((r) => `${r.from_user_id}>${r.to_user_id}:${toMinorUnits(Number(r.amount), base)}`)
    .sort()

describe('equal sums, the app and the database', () => {
  it('the list before the freeze is the list after it, and a carry does to it what the app said', async () => {
    const seen = { frozen: 0, tiedCreditors: 0, tiedDebtors: 0, rows: 0, same: 0, changed: 0, breaks: 0 }
    for (let n = 0; n < 90; n++) {
      const base = (['GBP', 'JPY', 'EUR'] as const)[n % 3]!
      const trip = await tiedTrip(base)
      const now = await sums(trip, base, false)
      const roster = shuffled(PEOPLE).map((id) => ({ user_id: id, active: true, user: { id, full_name: id } })) as never
      const people = buildSettleUpPeople({ expenses: now.expenses, settlements: now.settlements, carryovers: now.carryovers, baseCurrency: base, active: roster, all: roster })
      const list = computeRemainingSuggestions(now.expenses, now.settlements, people, base, true, now.carryovers)
      // the order the people and expenses arrive in makes no difference
      expect(computeRemainingSuggestions([...now.expenses].reverse(), now.settlements, [...people].reverse(), base, true, now.carryovers)).toEqual(list)
      const balances = new Map(computeBalances(now.expenses, now.settlements, PEOPLE, base, now.carryovers).balances.map((b) => [b.userId, b.netBalanceMinor]))
      const owed = [...balances.values()].filter((v) => v > 0), owing = [...balances.values()].filter((v) => v < 0)
      if (new Set(owed).size < owed.length) seen.tiedCreditors++
      if (new Set(owing).size < owing.length) seen.tiedDebtors++

      sb.signIn(ORG)
      const { error } = await sb.rpc('freeze_settlements', { p_trip_id: trip, p_snapshot: buildSnapshot(list, people, balances, base, true) as never, p_suggestions: buildFreezeSuggestions(list, base) as never, p_known_paid_ids: knownPaidIds(now.settlements) })
      sb.reset()
      expect(error).toBeNull()
      seen.frozen++
      const shown = list.map((t) => `${t.from}>${t.to}:${toMinorUnits(t.amount, base)}`).sort()
      const held = await listedRows(trip, base)
      expect(held).toEqual(shown)
      seen.rows += held.length

      const after = await sums(trip, base, true)
      const offers = [...PEOPLE].flatMap((me) => [...carryOffers(after, me)].filter(([, m]) => m < 0).map(([other, m]) => ({ from: me, to: other, minor: -m })))
      if (offers.length === 0) continue
      const o = offers[rnd(offers.length)]!
      const minor = rnd(2) ? o.minor : Math.max(1, Math.floor(o.minor / 2))
      const said = listAfterCarry(after, o.from, o.to, minor)
      const into = await seedTrip([ANNA, BEN, CAT, DAN], { currency: base })
      sb.signIn(ORG)
      const carried = await sb.rpc('add_settlement_carryover', { p_trip_id: into, p_source_trip_id: trip, p_from_user_id: o.from, p_to_user_id: o.to, p_amount: fromMinorUnits(minor, base), p_currency: base })
      sb.reset()
      const trimmed = await listedRows(trip, base)
      seen[said]++
      if (said === 'breaks') expect(carried.error?.hint).toBe('carry_breaks_list')
      else {
        expect(carried.error).toBeNull()
        if (said === 'same') expect(trimmed).toEqual(held)
        else expect(trimmed).not.toEqual(held)
      }
    }
    console.log(seen)
    expect(seen.tiedCreditors).toBeGreaterThan(20)
    expect(seen.tiedDebtors).toBeGreaterThan(20)
    expect(seen.changed).toBeGreaterThan(20)
  }, 600_000)
})
