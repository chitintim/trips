/**
 * Chains of 2 to 4 finished trips, with debts carried along them and paid, part paid, waiting, disputed or taken back at any step: nothing is offered
 * twice, nothing is taken off twice, and what is offered plus what was settled is what was owed.
 */
import { describe, expect, it } from 'vitest'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement, SettlementCarryover } from '../../../lib/queries/useSettlements'
import { carryOffers } from './carryOffers'
import { carriedOutAsLines } from '../../../lib/money/carried'
import { positions } from '../../../lib/money/position'

interface Trip { expenses: ExpenseWithDetails[]; settlements: Settlement[] }
const ME = 'me'
const SAM = 'sam'

function random(seed: number) {
  return () => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
}

const expense = (trip: number, n: number, payer: string, minor: number, currency: string): ExpenseWithDetails => {
  const unit = currency === 'JPY' ? 1 : 100
  return {
    id: `e${trip}-${n}`, trip_id: `t${trip}`, paid_by: payer, amount: minor / unit, currency, fx_rate: null, ai_parsed: false, status: null, description: 'x',
    line_items: [], claims: [], payment_date: '2026-01-01',
    splits: [{ user_id: payer === ME ? SAM : ME, amount: minor / unit }],
  } as unknown as ExpenseWithDetails
}

/**
 * The part of what trip `i` asks of ME and SAM that may be carried away: the payer's debt, or what it would be if what the other says they sent them, not yet
 * confirmed, were not counted, whichever is less (signed as `open` is). Worked out here, not asked of carryableDebts. Payments here are days apart, so none
 * looks like another.
 */
const carriable = (trips: Trip[], i: number, currency: string, open: number) => {
  if (open === 0) return 0
  const unit = currency === 'JPY' ? 1 : 100
  const payer = open > 0 ? SAM : ME
  const incoming = trips[i]!.settlements.filter((r) => r.to_user_id === payer && r.status === 'marked_paid').reduce((a, r) => a + Math.round(Number(r.amount) * unit), 0)
  return Math.sign(open) * Math.max(0, Math.min(Math.abs(open), Math.abs(open) - incoming)) || 0
}

/** Where ME stands on trip `i`, in minor units (above 0 = SAM owes me). */
const stands = (trips: Trip[], carried: SettlementCarryover[], i: number, currency: string) =>
  positions({
    ...trips[i]!,
    carryovers: [...carried.filter((c) => c.trip_id === `t${i}`), ...carriedOutAsLines(`t${i}`, carried, trips.map((_, n) => ({ id: `t${n}`, base_currency: currency })), [ME, SAM])],
    participantIds: [ME, SAM],
    baseCurrency: currency,
  }).get(ME) ?? 0

/** What one trip offers: the same function the screen uses. */
const offered = (trips: Trip[], carried: SettlementCarryover[], i: number, currency: string) =>
  carryOffers(
    {
      ...trips[i]!,
      carryovers: [...carried.filter((c) => c.trip_id === `t${i}`), ...carriedOutAsLines(`t${i}`, carried, trips.map((_, n) => ({ id: `t${n}`, base_currency: currency })), [ME, SAM])],
      participantIds: [ME, SAM],
      baseCurrency: currency,
      frozen: false,
    },
    ME,
  ).get(SAM) ?? 0

function run(seed: number, currency: 'GBP' | 'JPY') {
  const rand = random(seed)
  const unit = currency === 'JPY' ? 1 : 100
  const int = (n: number) => Math.floor(rand() * n)
  const count = 2 + int(3)
  const trips: Trip[] = Array.from({ length: count }, (_, i) => ({
    expenses: Array.from({ length: i === 0 ? 1 + int(2) : int(3) }, (_, n) => expense(i, n, int(2) ? ME : SAM, 1 + int(20000), currency)),
    settlements: [],
  }))
  // what Sam owes me, over everything, before any payment
  const owed = trips.flatMap((t) => t.expenses).reduce((sum, e) => sum + Math.round(Number(e.amount) * unit) * (e.paid_by === ME ? 1 : -1), 0)
  let settled = 0 // counted payments, positive = money that reached me
  const carried: SettlementCarryover[] = []
  const log: string[] = []
  let clock = Date.parse('2026-02-01')

  for (let step = 0; step < 12; step++) {
    const i = int(count)
    const here = offered(trips, carried, i, currency)
    const action = int(4)
    if (action === 0 && here !== 0) {
      const to = (i + 1 + int(count - 1)) % count
      // one carry per (source, direction), as the database has it
      const from = here > 0 ? SAM : ME
      if (carried.some((c) => c.source_trip_id === `t${i}` && c.from_user_id === from)) continue
      carried.push({ id: `c${step}`, trip_id: `t${to}`, source_trip_id: `t${i}`, from_user_id: from, to_user_id: from === SAM ? ME : SAM, amount: Math.abs(here) / unit, currency } as SettlementCarryover)
      log.push(`carry ${here} t${i}>t${to}`)
      expect(offered(trips, carried, i, currency), `${seed}: offered again after being carried: ${log.join(', ')}`).toBe(0)
    } else if (action === 1 && here !== 0) {
      const part = int(2) ? Math.abs(here) : 1 + int(Math.abs(here))
      const status = ['confirmed', 'marked_paid', 'disputed'][int(3)]!
      const before = stands(trips, carried, i, currency)
      clock += 3 * 86_400_000 // days apart: two equal payments are two payments
      trips[i]!.settlements.push({
        id: `s${step}`, trip_id: `t${i}`, from_user_id: here > 0 ? SAM : ME, to_user_id: here > 0 ? ME : SAM, amount: part / unit, currency,
        status: status === 'disputed' ? 'marked_paid' : status, receipt_disputed_at: status === 'disputed' ? '2026-03-01' : null, created_at: new Date(clock).toISOString(),
      } as unknown as Settlement)
      settled += here > 0 ? part : -part
      log.push(`${status} ${part} on t${i}`)
      // less whatever of it is owed only through money not yet confirmed: that is not offered until the answer
      expect(offered(trips, carried, i, currency), `${seed}: ${log.join(', ')}`).toBe(carriable(trips, i, currency, here > 0 ? before - part : before + part))
    } else if (action === 2) {
      // taken back ("I haven't paid yet"): the row is a proposal again and counts for nothing
      const row = trips[i]!.settlements.find((s) => s.status === 'marked_paid')
      if (!row) continue
      row.status = 'suggested'
      settled -= (row.from_user_id === SAM ? 1 : -1) * Math.round(Number(row.amount) * unit)
      log.push(`reversed on t${i}`)
    }
    // Every trip's own figure (the headline, Settle up, and the database's ledger plus waiting payments) is what it would offer: nothing is asked for twice.
    // The one difference: the database holds one carried line for each source trip and direction (already_carried), so what a trip still holds in a
    // direction it has already sent on is owed there and is offered nowhere else.
    let notOfferedAgain = 0
    let heldBack = 0
    const rows = trips.map((_, n) => ({ id: `t${n}`, base_currency: currency }))
    trips.forEach((t, n) => {
      const lines = [...carried.filter((c) => c.trip_id === `t${n}`), ...carriedOutAsLines(`t${n}`, carried, rows, [ME, SAM])]
      const stands = positions({ expenses: t.expenses, settlements: t.settlements, participantIds: [ME, SAM], baseCurrency: currency, carryovers: lines })
      const open = stands.get(ME) ?? 0
      const sentOn = open !== 0 && carried.some((c) => c.source_trip_id === `t${n}` && c.from_user_id === (open > 0 ? SAM : ME))
      // of what the trip asks for, only what stands without unconfirmed money is offered
      const may = carriable(trips, n, currency, open)
      if (sentOn) notOfferedAgain += open
      else heldBack += open - may
      expect(offered(trips, carried, n, currency), `${seed}: t${n} offers another figure than may be carried: ${log.join(', ')}`).toBe(sentOn ? 0 : may)
    })
    const total = trips.reduce((sum, _, n) => sum + offered(trips, carried, n, currency), 0)
    expect(total + notOfferedAgain + heldBack + settled, `${seed}: offered + settled is not what was owed: ${log.join(', ')}`).toBe(owed)
  }
}

describe('debts carried between trips', () => {
  it.each(['GBP', 'JPY'] as const)('%s: 3,000 chains', (currency) => {
    for (let seed = 1; seed <= 3000; seed++) run(seed, currency)
  })

  it('a debt carried into a trip and paid there is offered from nowhere', () => {
    const trips: Trip[] = [{ expenses: [expense(0, 0, SAM, 5000, 'GBP')], settlements: [] }, { expenses: [], settlements: [] }]
    const carried = [{ id: 'c', trip_id: 't1', source_trip_id: 't0', from_user_id: ME, to_user_id: SAM, amount: 50, currency: 'GBP' }] as SettlementCarryover[]
    trips[1]!.settlements.push({ id: 'p', trip_id: 't1', from_user_id: ME, to_user_id: SAM, amount: 50, currency: 'GBP', status: 'marked_paid', created_at: '2026-02-01T00:00:00Z' } as unknown as Settlement)
    expect([offered(trips, carried, 0, 'GBP'), offered(trips, carried, 1, 'GBP')]).toEqual([0, 0])
  })
})

// Re-walk fault 2, review/140 B1: an offer worked out pair by pair kept a debt between two people who were square on a trip settled by the fewest payments.
describe('a trip that is all square', () => {
  it('offers nothing to carry, however it was settled', () => {
    const expense = (id: string, payer: string, owes: string) =>
      ({ id, trip_id: 't', paid_by: payer, amount: 30, currency: 'GBP', fx_rate: null, ai_parsed: false, status: null, line_items: [], claims: [], splits: [{ user_id: owes, amount: 30 }] }) as never
    // Anna paid for Ben, Ben paid for Cat: Cat paying Anna settles everybody
    const open = carryOffers(
      {
        expenses: [expense('1', 'anna', 'ben'), expense('2', 'ben', 'cat')],
        settlements: [{ id: 's', trip_id: 't', from_user_id: 'cat', to_user_id: 'anna', amount: 30, currency: 'GBP', status: 'confirmed' }] as never,
        carryovers: [],
        participantIds: ['anna', 'ben', 'cat'],
        baseCurrency: 'GBP',
        frozen: false,
      },
      'anna',
    )
    expect([...open]).toEqual([])
  })
})
