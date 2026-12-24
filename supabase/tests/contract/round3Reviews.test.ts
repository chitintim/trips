/**
 * The round 3 reviews' server fixes, as the app meets them (fix round FD):
 *   - the hints of set_reply_for and of the three-decimal and carried-balance rules, through the calls the app makes;
 *   - a carried balance: trip_ledger_minor on the trip it came from equals the app's own sums when the line is read the other way round, over random pairs of trips
 *     with foreign money, part-claimed receipts and payments (the contract the app's side follows), and the amount the app offers to bring over is never refused.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { computePairwiseBreakdown } from '../../../src/features/expenses/money-space/moneyPosition'
import { countWaiting } from '../../../src/lib/money/position'
import { toMinorUnits } from '../../../src/lib/money/minorUnits'
import type { SettlementCarryover } from '../../../src/lib/queries/useSettlements'
import { moneyOf } from './live'
import { ANNA, BEN, CAT, ORG, buildWorld, iso, one, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

const PEOPLE = [ORG, ANNA, BEN, CAT]
const hint = async (call: PromiseLike<{ error: { hint?: string; code?: string } | null }>) => {
  const { error } = await call
  return error ? error.hint || error.code : 'ok'
}
const reply = (trip: string, user: string, status: string) => sb.rpc('set_reply_for', { p_trip_id: trip, p_user_id: user, p_status: status, p_note: null })

describe('reply for somebody: the hints the screen is told', () => {
  it('their own answer, after the organiser resets the replies, is still theirs', async () => {
    const trip = await seedTrip([ANNA])
    await sb.admin(`update public.trips set confirmation_enabled = true where id = $1`, [trip])
    sb.signIn(ANNA)
    await sb.from('trip_participants').update({ confirmation_status: 'declined' }).eq('trip_id', trip).eq('user_id', ANNA)
    sb.signIn(ORG)
    expect(await hint(reply(trip, ANNA, 'interested'))).toBe('they_said_no')
    expect(await hint(sb.rpc('reset_trip_confirmations', { p_trip_id: trip, p_include_declined: true }))).toBe('ok')
    expect(await hint(reply(trip, ANNA, 'confirmed'))).toBe('they_answered')
    sb.reset()
  })
  it('a finished trip and an archived one keep their own hints', async () => {
    const over = await seedTrip([ANNA], { start: -9, end: -5 })
    const shut = await seedTrip([ANNA])
    await sb.admin(`update public.trips set confirmation_enabled = true where id in ($1, $2)`, [over, shut])
    await sb.admin(`update public.trips set archived_at = now() where id = $1`, [shut])
    sb.signIn(ORG)
    expect(await hint(reply(over, ANNA, 'confirmed'))).toBe('trip_over')
    expect(await hint(reply(shut, ANNA, 'confirmed'))).toBe('archived')
    sb.reset()
  })
})

describe('a three-decimal currency', () => {
  it('cannot be saved as the trip\'s currency by the second save of "New trip"', async () => {
    const trip = await seedTrip([ANNA])
    sb.signIn(ORG)
    expect(await hint(sb.from('trips').update({ base_currency: 'KWD' }).eq('id', trip).select('id'))).toBe('three_decimal_base')
    sb.reset()
    expect((await one<{ c: string }>(`select base_currency c from public.trips where id = $1`, [trip])).c).toBe('GBP')
  })
})

let seed = 20261224
const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
const pick = <T,>(a: T[]) => a[rnd(a.length)]

async function randomTrip(base: 'GBP' | 'JPY') {
  const trip = await seedTrip([ANNA, BEN, CAT], { status: 'trip_completed', start: -20, end: -15, currency: base })
  const money = (max: number) => (base === 'JPY' ? 1 + rnd(max) : Number(((1 + rnd(max * 100)) / 100).toFixed(2)))
  for (let i = 0; i < 2 + rnd(5); i++) {
    const id = uuid(), foreign = rnd(3) === 0, amount = money(900), payer = pick(PEOPLE)
    const cur = foreign ? (base === 'GBP' ? 'EUR' : 'USD') : base
    const rate = foreign ? (base === 'GBP' ? 0.8413 : 151.37) : null
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, fx_rate, description, payment_date) values ($1,$2,$3,$4,$5,$6,'r',$7)`, [id, trip, payer, amount, cur, rate, iso(-16)])
    const among = PEOPLE.filter(() => rnd(3) > 0)
    const share = among.length ? among : [payer]
    if (rnd(5) === 0) {
      // an itemised receipt, claimed in part
      const line = uuid()
      await sb.admin(`insert into public.expense_line_items(id, expense_id, name_original, quantity, unit_price, subtotal, total_amount, line_number) values ($1,$2,'l',1,$3,$3,$3,1)`, [line, id, amount])
      await sb.admin(`update public.expenses set ai_parsed = true, status = 'pending_allocation' where id = $1`, [id])
      const claimer = pick(PEOPLE)
      await sb.admin(`insert into public.expense_item_claims(expense_id, line_item_id, user_id, quantity_claimed, amount_owed, source, created_by) values ($1,$2,$3,1,$4,'self',$3)`, [id, line, claimer, Math.max(base === 'JPY' && !foreign ? 1 : 0.01, Number((amount / 3).toFixed(base === 'JPY' && !foreign ? 0 : 2)))])
    } else {
      const each = Number((amount / share.length).toFixed(2))
      for (const [j, u] of share.entries()) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, u, j === 0 ? Number((amount - each * (share.length - 1)).toFixed(2)) : each])
    }
  }
  for (let i = 0; i < rnd(4); i++) {
    const from = pick(PEOPLE), to = pick(PEOPLE.filter((p) => p !== from))
    await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,$4,$5,$6,now(),$2)`, [trip, from, to, money(200), base, pick(['confirmed', 'marked_paid'])])
  }
  return trip
}

/** A line carried OUT of a trip counts there as the same line the other way round (the app's side of 20261224140000). */
async function sums(trip: string, base: string) {
  const { expenses, settlements, carryovers } = await moneyOf(trip)
  const out = (await sb.admin<SettlementCarryover>(`select * from public.settlement_carryovers where source_trip_id = $1`, [trip])).map((c) => ({ ...c, amount: Number(c.amount), from_user_id: c.to_user_id, to_user_id: c.from_user_id }))
  const all = [...carryovers, ...out].filter((c) => c.currency === base)
  return { expenses, settlements, all }
}

describe('a carried balance, over random trips', () => {
  it('the database\'s ledger on both trips is the app\'s, and what the app offers to bring over is accepted', async () => {
    const wrong: unknown[] = []
    let carried = 0, offeredByNonOrganiser = 0
    for (let n = 0; n < 30; n++) {
      const base = n % 3 === 0 ? 'JPY' : 'GBP'
      const source = await randomTrip(base)
      // the next trip is organised by ANNA, who is only a participant on the source
      const target = await seedTrip([ORG, BEN, CAT], { currency: base })
      await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1, $2, 'organizer') on conflict (trip_id, user_id) do update set role = 'organizer', active = true`, [target, ANNA])
      for (let step = 0; step < 2; step++) {
        const { expenses, settlements, all } = await sums(source, base)
        const rows = computePairwiseBreakdown(expenses, [...countWaiting(settlements, base), ...[]], PEOPLE, ANNA, base)
        // what ANNA's screen offers: the pair's balance on the source, less and plus what has been carried between them already
        for (const row of rows) {
          let open = row.netMinor
          for (const c of all) {
            const pair = (c.from_user_id === ANNA && c.to_user_id === row.userId) || (c.from_user_id === row.userId && c.to_user_id === ANNA)
            if (pair) open += (c.to_user_id === ANNA ? 1 : -1) * toMinorUnits(c.amount, base)
          }
          if (Math.abs(open) < 2) continue
          const [from, to] = open > 0 ? [row.userId, ANNA] : [ANNA, row.userId]
          sb.signIn(ANNA)
          const got = await hint(sb.rpc('add_settlement_carryover', { p_trip_id: target, p_source_trip_id: source, p_from_user_id: from, p_to_user_id: to, p_amount: Math.abs(open) / (base === 'JPY' ? 1 : 100), p_currency: base }))
          sb.reset()
          if (got === 'ok') { carried++; offeredByNonOrganiser++ } else if (got !== 'already_carried') wrong.push({ n, step, base, got, open })
        }
        for (const trip of [source, target]) {
          const now = await sums(trip, base)
          const app = new Map(computeBalances(now.expenses, now.settlements, PEOPLE, base, now.all).balances.map((b) => [b.userId, b.netBalanceMinor]))
          const db = new Map((await sb.admin<{ user_id: string; net_minor: string }>(`select * from public.trip_ledger_minor($1)`, [trip])).map((r) => [r.user_id, Number(r.net_minor)]))
          for (const p of PEOPLE) if ((app.get(p) ?? 0) !== (db.get(p) ?? 0)) wrong.push({ n, step, base, trip: trip === source ? 'source' : 'target', p, app: app.get(p), db: db.get(p) })
        }
        if (wrong.length) break
      }
      if (wrong.length) break
    }
    expect(wrong.slice(0, 4)).toEqual([])
    expect(carried).toBeGreaterThan(30)
    expect(offeredByNonOrganiser).toBeGreaterThan(30)
  }, 240_000)
})
