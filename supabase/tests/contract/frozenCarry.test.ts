/**
 * What the database leaves behind when a balance is carried off a frozen trip, in the two shapes people can meet (review 160 S2; RS report item 2). The browser
 * test e2e/browser/frozen-carry.spec.ts shows each person these same rows; this file is what keeps them the database's own.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { buildSnapshot, computeRemainingSuggestions } from '../../../src/features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../../src/features/expenses/settle-up/settleUpPeople'
import { buildFreezeSuggestions } from '../../../src/features/expenses/settle-up/settlementFreeze'
import shared from '../../../e2e/support/fixtures/frozenCarry.json'
import { moneyOf } from './live'
import { ANNA, BEN, CAT, DAN, ORG, buildWorld, iso, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

const WHO: Record<string, string> = { a: ANNA, b: BEN, c: CAT, d: DAN }
const name = (id: string) => Object.keys(WHO).find((k) => WHO[k] === id) ?? id

describe.each(shared.cases)('carried off a frozen trip: $name', (c) => {
  it('leaves these listed payments, this carried line and no other line of activity', async () => {
    const ids = Object.values(WHO)
    const from = await seedTrip(ids, { status: 'trip_completed', start: -20, end: -15, currency: 'GBP' })
    const into = await seedTrip(ids, { currency: 'GBP' })
    // whoever carries it organises both (fixture: the guard on who may change a role is not what is asked here)
    await sb.db.exec(`SET session_replication_role = replica`)
    for (const trip of [from, into]) await sb.admin(`update public.trip_participants set role = 'organizer' where trip_id = $1 and user_id = $2`, [trip, WHO[c.by]])
    await sb.db.exec(`SET session_replication_role = origin`)
    for (const e of shared.expenses) {
      const id = uuid()
      await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,$4,'GBP',$5,$6)`, [id, from, WHO[e.paid_by], e.amount, e.description, iso(-16)])
      await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, WHO[e.owes], e.amount])
    }
    const now = await moneyOf(from)
    const roster = [ORG, ...ids].map((id) => ({ user_id: id, active: true, user: { id, full_name: id } })) as never
    const people = buildSettleUpPeople({ expenses: now.expenses, settlements: now.settlements, carryovers: now.carryovers, baseCurrency: 'GBP', active: roster, all: roster })
    const list = computeRemainingSuggestions(now.expenses, now.settlements, people, 'GBP', true, now.carryovers)
    const balances = new Map(computeBalances(now.expenses, now.settlements, ids, 'GBP', now.carryovers).balances.map((x) => [x.userId, x.netBalanceMinor]))
    sb.signIn(ORG)
    expect((await sb.rpc('freeze_settlements', { p_trip_id: from, p_snapshot: buildSnapshot(list, people, balances, 'GBP', true) as never, p_suggestions: buildFreezeSuggestions(list, 'GBP') as never, p_known_paid_ids: [] })).error).toBeNull()
    const listed = async () =>
      (await sb.admin<{ from_user_id: string; to_user_id: string; amount: string; status: string }>(`select * from public.settlements where trip_id = $1`, [from]))
        .map((s) => [name(s.from_user_id), name(s.to_user_id), Number(s.amount), s.status])
        .sort()
    const feed = async () => (await sb.admin<{ verb: string }>(`select verb from public.activity_feed where trip_id = any($1) order by created_at`, [[from, into]])).map((r) => r.verb)
    expect(await listed()).toEqual(c.listed_before)
    const before = await feed()

    sb.signIn(WHO[c.by]!)
    const { error } = await sb.rpc('add_settlement_carryover', { p_trip_id: into, p_source_trip_id: from, p_from_user_id: WHO[c.carry.from], p_to_user_id: WHO[c.carry.to], p_amount: c.carry.amount, p_currency: 'GBP' })
    sb.reset()
    expect(error).toBeNull()

    expect(await listed()).toEqual(c.listed_after)
    expect((await feed()).slice(before.length)).toEqual(c.activity_added)
    const lines = await sb.admin<{ trip_id: string; source_trip_id: string; from_user_id: string; to_user_id: string; amount: string }>(`select * from public.settlement_carryovers where source_trip_id = $1`, [from])
    expect(lines.map((l) => [l.trip_id === into, name(l.from_user_id), name(l.to_user_id), Number(l.amount)])).toEqual([[true, c.carry.from, c.carry.to, c.carry.amount]])
  })
})
