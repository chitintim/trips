/** The app and the database agree on carried balances: its own carried-line read and sums against trip_ledger_minor over chains of trips, and every offer and freeze it suggests is accepted. */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { carryoverCandidateMinor } from '../../../src/features/expenses/settle-up/carryoverDedupe'
import { computeRemainingSuggestions, buildSnapshot } from '../../../src/features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../../src/features/expenses/settle-up/settleUpPeople'
import { buildFreezeSuggestions, knownPaidIds } from '../../../src/features/expenses/settle-up/settlementFreeze'
import { fetchSettlementCarryovers, type SettlementCarryover } from '../../../src/lib/queries/useSettlements'
import { fromMinorUnits } from '../../../src/lib/money/minorUnits'
import { moneyOf } from './live'
import { ANNA, BEN, CAT, ORG, buildWorld, iso, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)
const PEOPLE = [ORG, ANNA, BEN, CAT]
let seed = 77
const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
const pick = <T,>(a: T[]) => a[rnd(a.length)]!

async function randomTrip(base: 'GBP' | 'JPY', annaRuns: boolean) {
  const trip = await seedTrip([BEN, CAT], { status: 'trip_completed', start: -20, end: -15, currency: base })
  await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1,$2,$3)`, [trip, ANNA, annaRuns ? 'organizer' : 'participant'])
  for (let i = 0; i < rnd(4); i++) {
    const id = uuid(), amount = base === 'JPY' ? 1 + rnd(900) : (1 + rnd(90000)) / 100, payer = pick(PEOPLE)
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,$4,$5,'r',$6)`, [id, trip, payer, amount, base, iso(-16)])
    const among = PEOPLE.filter(() => rnd(3) > 0)
    const share = among.length ? among : [payer]
    const unit = base === 'JPY' ? 1 : 100
    const each = Math.floor((amount * unit) / share.length)
    for (const [j, u] of share.entries()) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, u, (j === 0 ? Math.round(amount * unit) - each * (share.length - 1) : each) / unit])
  }
  for (let i = 0; i < rnd(3); i++) {
    const from = pick(PEOPLE), to = pick(PEOPLE.filter((p) => p !== from))
    await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,$4,$5,$6,now(),$2)`, [trip, from, to, 1 + rnd(200), base, pick(['confirmed', 'marked_paid'])])
  }
  return trip
}

async function appSums(trip: string) {
  sb.signIn(ORG)
  const carryovers = await fetchSettlementCarryovers(trip)
  sb.reset()
  return { ...(await moneyOf(trip)), carryovers }
}

/** The database's numerics arrive as strings. */
const asNumbers = (rows: unknown[]) => (rows as SettlementCarryover[]).map((c) => ({ ...c, amount: Number(c.amount) }))

describe('the app and the database on carried balances', () => {
  it('agree on every trip of a chain, and the app\'s offers and freeze are accepted', async () => {
    const wrong: unknown[] = []
    let carried = 0, frozen = 0
    for (let n = 0; n < 25; n++) {
      const base = n % 3 === 0 ? 'JPY' : 'GBP'
      const chain = [await randomTrip(base, false), await randomTrip(base, true), await randomTrip(base, true)]
      for (let step = 0; step < 6 && !wrong.length; step++) {
        const i = rnd(3), target = chain[pick([1, 2].filter((k) => k !== i))]!, source = chain[i]!
        const s = await appSums(source)
        const into = await sb.admin<never>(`select * from public.settlement_carryovers where trip_id = $1`, [source])
        const out = await sb.admin<never>(`select * from public.settlement_carryovers where source_trip_id = $1`, [source])
        for (const other of PEOPLE.filter((p) => p !== ANNA)) {
          const open = carryoverCandidateMinor({ expenses: s.expenses, settlements: s.settlements, carriedIn: asNumbers(into), carriedOut: asNumbers(out), participantIds: PEOPLE, baseCurrency: base, currentUserId: ANNA, otherUserId: other })
          if (Math.abs(open) < 2) continue
          const [from, to] = open > 0 ? [other, ANNA] : [ANNA, other]
          sb.signIn(ANNA)
          const { error } = await sb.rpc('add_settlement_carryover', { p_trip_id: target, p_source_trip_id: source, p_from_user_id: from, p_to_user_id: to, p_amount: fromMinorUnits(Math.abs(open), base), p_currency: base })
          sb.reset()
          if (!error) carried++
          else if (error.hint !== 'already_carried') wrong.push({ n, step, hint: error.hint, open })
          break
        }
        for (const [k, trip] of chain.entries()) {
          const now = await appSums(trip)
          const app = new Map(computeBalances(now.expenses, now.settlements, PEOPLE, base, now.carryovers).balances.map((b) => [b.userId, b.netBalanceMinor]))
          const db = new Map((await sb.admin<{ user_id: string; net_minor: string }>(`select * from public.trip_ledger_minor($1)`, [trip])).map((r) => [r.user_id, Number(r.net_minor)]))
          for (const p of PEOPLE) if ((app.get(p) ?? 0) !== (db.get(p) ?? 0)) wrong.push({ n, step, k, p, app: app.get(p), db: db.get(p) })
        }
      }
      if (wrong.length) break
      // freeze each trip with what the app suggests
      for (const trip of chain) {
        const now = await appSums(trip)
        const roster = PEOPLE.map((id) => ({ user_id: id, active: true, user: { id, full_name: id } })) as never
        const people = buildSettleUpPeople({ expenses: now.expenses, settlements: now.settlements, carryovers: now.carryovers, baseCurrency: base, active: roster, all: roster })
        const list = computeRemainingSuggestions(now.expenses, now.settlements, people, base, true, now.carryovers)
        const balances = new Map(computeBalances(now.expenses, now.settlements, PEOPLE, base, now.carryovers).balances.map((b) => [b.userId, b.netBalanceMinor]))
        sb.signIn(ORG)
        const { error } = await sb.rpc('freeze_settlements', { p_trip_id: trip, p_snapshot: buildSnapshot(list, people, balances, base, true) as never, p_suggestions: buildFreezeSuggestions(list, base) as never, p_known_paid_ids: knownPaidIds(now.settlements) })
        sb.reset()
        if (!error) frozen++
        else if (error.hint !== 'duplicate_payments') wrong.push({ n, trip, hint: error.hint, message: error.message })
      }
      if (wrong.length) break
    }
    console.log({ carried, frozen })
    expect(wrong.slice(0, 5)).toEqual([])
    expect(carried).toBeGreaterThan(30)
    expect(frozen).toBeGreaterThan(50)
  }, 600_000)
})

/** EXPECTED TO FAIL until review/143 item 8 is done: the database takes the same phantom debt (its check is pair by pair too). Then `it`. */
describe('a trip that is all square, at the database', () => {
  it.fails("refuses a balance carried out of it", async () => {
    const source = await seedTrip([BEN, CAT], { status: 'trip_completed', start: -20, end: -15, currency: 'GBP' })
    const target = await seedTrip([BEN], { currency: 'GBP' })
    await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1,$2,'participant'), ($3,$2,'organizer')`, [source, ANNA, target])
    for (const [payer, owes] of [[ANNA, BEN], [BEN, CAT]]) {
      const id = uuid()
      await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,30,'GBP','r',$4)`, [id, source, payer, iso(-16)])
      await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,30)`, [id, owes])
    }
    await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,30,'GBP','confirmed',now(),$2)`, [source, CAT, ANNA])
    const net = await sb.admin<{ net_minor: string }>(`select * from public.trip_ledger_minor($1)`, [source])
    expect(net.every((r) => Number(r.net_minor) === 0)).toBe(true)
    sb.signIn(ANNA)
    const { error } = await sb.rpc('add_settlement_carryover', { p_trip_id: target, p_source_trip_id: source, p_from_user_id: BEN, p_to_user_id: ANNA, p_amount: 30, p_currency: 'GBP' })
    sb.reset()
    expect(error).not.toBeNull()
  })
})
