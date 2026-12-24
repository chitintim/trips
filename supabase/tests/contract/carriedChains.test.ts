/** The app and the database agree on carried balances: its own carried-line read and sums against trip_ledger_minor over chains of trips, and every offer and freeze it suggests is accepted. */
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})

import { computeBalances } from '../../../src/features/expenses/lib/balances'
import { carriedOutAsLines } from '../../../src/lib/money/carried'
import { carryOffers, type CarrySource } from '../../../src/features/expenses/settle-up/carryOffers'
import { findDuplicatePayments, heldPayers, positions } from '../../../src/lib/money/position'
import { computeRemainingSuggestions, buildSnapshot } from '../../../src/features/expenses/settle-up/settleUpLogic'
import { buildSettleUpPeople } from '../../../src/features/expenses/settle-up/settleUpPeople'
import { buildFreezeSuggestions, knownPaidIds } from '../../../src/features/expenses/settle-up/settlementFreeze'
import { fetchSettlementCarryovers, type SettlementCarryover } from '../../../src/lib/queries/useSettlements'
import { fromMinorUnits, toMinorUnits, toMinorUnits } from '../../../src/lib/money/minorUnits'
import heldCases from '../../functions/_shared/money/heldCases.json'
import { moneyOf } from './live'
import { ADMIN, ANNA, BEN, CAT, DAN, ORG, buildWorld, iso, sb, seedTrip, uuid } from './world'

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
        const offers = carryOffers({ expenses: s.expenses, settlements: s.settlements, carryovers: [...asNumbers(into), ...carriedOutAsLines(source, asNumbers(out), chain.map((id) => ({ id, base_currency: base })), PEOPLE)], participantIds: PEOPLE, baseCurrency: base, frozen: false }, ANNA)
        for (const [other, open] of offers) {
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

/** review/143 items 8 and 18: the database must not take the phantom debt either. */
describe('a trip that is all square, at the database', () => {
  it("refuses a balance carried out of it", async () => {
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

/**
 * The ceiling of guard_carried_debt (145-contract B4) against the app's one position rule, over chains of three finished trips with three to five
 * people, each settled by fewest payments or by everyone paying back, frozen or not, partly or wholly, with the functions the app calls.
 */
describe('the database never takes a carried debt nobody owes', () => {
  const CROWD = [ORG, ANNA, BEN, CAT, DAN]
  let state = 4141
  const roll = (n: number) => { state = (state * 48271) % 2147483647; return state % n }

  /** As a signed-in person, and always rolled back: what the database says, without keeping the line. */
  async function wouldTake(uid: string, target: string, source: string, from: string, to: string, minor: number, currency: string) {
    await sb.db.exec('BEGIN')
    try {
      await sb.db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
      await sb.db.exec('SET LOCAL ROLE authenticated; SET LOCAL search_path = public, extensions')
      await sb.db.query(`select public.add_settlement_carryover($1,$2,$3,$4,$5,$6)`, [target, source, from, to, fromMinorUnits(minor, currency), currency])
      return 'taken'
    } catch (e) {
      return (e as { hint?: string; code?: string }).hint || (e as { code?: string }).code || String(e)
    } finally {
      await sb.db.exec('ROLLBACK')
    }
  }

  async function as<T = unknown>(uid: string, fn: string, args: Record<string, unknown>) {
    sb.signIn(uid)
    const { data, error } = await sb.rpc(fn, args)
    sb.reset()
    return { data: data as T, error }
  }

  // the shared held cases (heldCases.json: the app's and the server's tests read the same file): my_pay_held and the carry ceiling give the same answer
  it.each(heldCases.cases)('held case, at the database: $name', async (c) => {
    const who: Record<string, string> = { sam: ANNA, olivia: ORG }
    const src = await seedTrip([ANNA], { status: 'trip_completed', start: -20, end: -15, currency: 'GBP' })
    const target = await seedTrip([ANNA], { currency: 'GBP' })
    for (const e of c.expenses) {
      const id = uuid()
      await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,$4,'GBP','r',$5)`, [id, src, who[e.paid_by], e.amount, iso(-16)])
      for (const sp of e.splits) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [id, who[sp.user_id], sp.amount])
    }
    for (const r of c.settlements) await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by, receipt_disputed_at) values ($1,$2,$3,$4,'GBP',$5,now(),$2,$6)`, [src, who[r.from_user_id], who[r.to_user_id], r.amount, r.status, r.receipt_disputed_at])
    const payer = who[c.payer]!
    const held = (c.held as string[]).includes(c.payer)
    expect((await as(payer, 'my_pay_held', { p_trip_id: src })).data).toBe(held)
    // one penny of the payer's debt to the other: refused for a held payer, taken for anybody else who owes
    expect(await wouldTake(ORG, target, src, payer, who[c.receiver]!, 1, 'GBP')).toBe(held ? 'carry_more_than_owed' : 'taken')
  })

  interface ChainTrip { id: string; ids: string[]; currency: string; fewest: boolean }

  async function source(currency: 'GBP' | 'JPY', everyone: string[]): Promise<ChainTrip> {
    const some = everyone.filter(() => roll(4) > 0)
    const ids = [...new Set([ORG, ...(some.length >= 3 ? some : everyone)])]
    const id = await seedTrip(ids.filter((p) => p !== ORG), { status: 'trip_completed', start: -20, end: -15, currency })
    const unit = currency === 'JPY' ? 1 : 100
    for (let i = 0; i < 1 + roll(4); i++) {
      const who = ids.filter(() => roll(3) > 0)
      const among = who.length ? who : [ids[0]!]
      const parts = among.map(() => 1 + roll(5000))
      const e = uuid()
      await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,$4,$5,'r',$6)`, [e, id, ids[roll(ids.length)], parts.reduce((a, b) => a + b, 0) / unit, currency, iso(-16)])
      for (const [j, u] of among.entries()) await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [e, u, parts[j]! / unit])
    }
    return { id, ids, currency, fewest: roll(2) === 0 }
  }

  /** The reads and sums of the app, with its real carried-line function. */
  async function seen(t: ChainTrip): Promise<CarrySource> {
    const s = await appSums(t.id)
    const [row] = await sb.admin<{ frozen: boolean }>(`select settlement_snapshot is not null as frozen from public.trips where id = $1`, [t.id])
    return { expenses: s.expenses, settlements: s.settlements, carryovers: s.carryovers, participantIds: t.ids, baseCurrency: t.currency, frozen: row!.frozen }
  }

  const listed = (s: CarrySource, t: ChainTrip) =>
    computeRemainingSuggestions(s.expenses, s.settlements, t.ids.map((id) => ({ userId: id, name: id })), t.currency, t.fewest, s.carryovers)

  /** Settled as people do it: perhaps frozen; then none, some or all of the listed payments sent, most of them confirmed, one now and then sent twice. */
  async function settle(t: ChainTrip) {
    const now = await seen(t)
    const list = listed(now, t)
    const freeze = !now.frozen && findDuplicatePayments(now.settlements, t.currency).length === 0 && roll(2) === 0
    if (freeze) {
      const roster = t.ids.map((id) => ({ user_id: id, active: true, user: { id, full_name: id } })) as never
      const people = buildSettleUpPeople({ expenses: now.expenses, settlements: now.settlements, carryovers: now.carryovers, baseCurrency: t.currency, active: roster, all: roster })
      const balances = new Map(computeBalances(now.expenses, now.settlements, t.ids, t.currency, now.carryovers).balances.map((b) => [b.userId, b.netBalanceMinor]))
      const { error } = await as(ORG, 'freeze_settlements', { p_trip_id: t.id, p_snapshot: buildSnapshot(list, people, balances, t.currency, t.fewest), p_suggestions: buildFreezeSuggestions(list, t.currency), p_known_paid_ids: knownPaidIds(now.settlements) })
      expect(error).toBeNull()
    }
    const share = roll(3) // 0 = wholly, 1 = partly, 2 = hardly at all
    const skipped = () => (share === 1 && roll(2) === 0) || (share === 2 && roll(4) > 0)
    const confirm = async (to: string, id: string) => {
      if (roll(4) > 0) expect((await as(to, 'set_payment_status', { p_settlement_id: id, p_from: 'marked_paid', p_to: 'confirmed', p_details: {} })).error).toBeNull()
    }
    const rows = (await seen(t)).settlements.filter((r) => r.status === 'suggested')
    if (freeze || rows.length > 0) {
      // a frozen trip is paid from its listed rows
      for (const r of rows) {
        if (skipped()) continue
        const { error } = await as(r.from_user_id, 'set_payment_status', { p_settlement_id: r.id, p_from: 'suggested', p_to: 'marked_paid', p_details: {} })
        expect(error).toBeNull()
        await confirm(r.to_user_id, r.id)
      }
      return
    }
    for (const p of list) {
      if (skipped()) continue
      const amount = share === 1 && roll(3) === 0 ? fromMinorUnits(Math.max(1, Math.floor(toMinorUnits(p.amount, t.currency) / 2)), t.currency) : p.amount
      const send = () => as<{ id: string }>(p.from, 'record_payment', { p_trip_id: t.id, p_to_user: p.to, p_amount: amount, p_note: null, p_client_id: uuid(), p_confirm_over: true })
      const sent = await send()
      expect(sent.error).toBeNull()
      if (roll(12) === 0) await send()
      await confirm(p.to, sent.data.id)
    }
  }

  it('takes every offer of the app, refuses a unit more, and refuses anything when either is square, organisers and site admins too', async () => {
    const wrong: unknown[] = []
    const n = { chains: 0, offers: 0, over: 0, square: 0, carried: 0, held: 0 }
    for (let c = 0; c < 64 && !wrong.length; c++) {
      const currency = c % 2 === 0 ? 'GBP' : 'JPY'
      const everyone = CROWD.slice(0, 3 + roll(3))
      const chain = [await source(currency, everyone), await source(currency, everyone), await source(currency, everyone)]
      // where the probes are written: everybody is on it, the organiser and the site admin run it
      const probe = await seedTrip(CROWD.filter((p) => p !== ORG), { currency })
      await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1,$2,'organizer') on conflict (trip_id, user_id) do update set role = 'organizer'`, [probe, ADMIN])
      for (const t of chain) await settle(t)
      n.chains++

      const check = async (step: string) => {
        for (const [k, t] of chain.entries()) {
          const s = await seen(t)
          const app = new Map(computeBalances(s.expenses, s.settlements, t.ids, currency, s.carryovers).balances.map((b) => [b.userId, b.netBalanceMinor]))
          const db = new Map((await sb.admin<{ user_id: string; net_minor: string }>(`select * from public.trip_ledger_minor($1)`, [t.id])).map((r) => [r.user_id, Number(r.net_minor)]))
          for (const p of t.ids) if ((app.get(p) ?? 0) !== (db.get(p) ?? 0)) wrong.push({ c, step, k, what: 'ledger', p, app: app.get(p), db: db.get(p) })

          const sums = { expenses: s.expenses, settlements: s.settlements, participantIds: t.ids, baseCurrency: currency, carryovers: s.carryovers, frozen: s.frozen }
          const at = positions(sums)
          // Held, worked out here rather than asked of heldPayers: they owe, and would not if what others say they sent them (not yet confirmed) were not counted.
          // Look-alikes (same pair and amount; every payment here is made within the hour) count once, and not at all beside one that arrived.
          const held = new Set(t.ids.filter((p) => {
            const incoming = new Map<string, number>()
            for (const r of s.settlements) if (r.to_user_id === p && r.status === 'marked_paid') incoming.set(`${r.from_user_id}:${r.amount}`, toMinorUnits(r.amount, currency))
            for (const r of s.settlements) if (r.to_user_id === p && r.status === 'confirmed') incoming.delete(`${r.from_user_id}:${r.amount}`)
            const now = at.get(p) ?? 0
            return now < 0 && now + [...incoming.values()].reduce((a, v) => a + v, 0) >= 0
          }))
          for (const p of t.ids) if (held.has(p) !== heldPayers(sums).has(p)) wrong.push({ c, step, k, what: 'held', p, at: at.get(p) })
          if (held.size) n.held++
          const taken = new Set((await sb.admin<{ k: string }>(`select from_user_id || '>' || to_user_id as k from public.settlement_carryovers where source_trip_id = $1`, [t.id])).map((r) => r.k))
          const offered = new Map(t.ids.map((me) => [me, carryOffers(s, me)]))
          for (const from of t.ids) for (const to of t.ids) {
            if (from === to || taken.has(`${from}>${to}`)) continue
            // nothing is carried off somebody who owes only because of money not yet confirmed (147 HP 1)
            const ceiling = held.has(from) ? 0 : Math.max(0, Math.min(-(at.get(from) ?? 0), at.get(to) ?? 0))
            const offer = offered.get(to)!.get(from) ?? 0
            const say = (what: string, extra: unknown) => wrong.push({ c, step, k, currency, what, extra, ceiling, offer, from: at.get(from), to: at.get(to) })
            if (offer > ceiling) say('offer above the ceiling', offer)
            if (offer > 0) {
              n.offers++
              const got = await wouldTake(ORG, probe, t.id, from, to, offer, currency)
              if (got !== 'taken') say('offer refused', got)
            }
            if (ceiling > 0 && ceiling !== offer) {
              const got = await wouldTake(ORG, probe, t.id, from, to, ceiling, currency)
              if (got !== 'taken') say('ceiling refused', got)
            }
            const who = roll(2) === 0 ? ORG : ADMIN
            const got = await wouldTake(who, probe, t.id, from, to, ceiling + 1, currency)
            if (got !== 'carry_more_than_owed') say('a unit more', got)
            if (ceiling === 0) n.square++
            else n.over++
          }
        }
      }
      await check('settled')

      // one real offer brought over to a later trip of the chain, then everything again, and more settling there
      for (const [k, t] of chain.slice(0, 2).entries()) {
        const s = await seen(t)
        const me = t.ids.find((p) => [...carryOffers(s, p).values()].some((v) => v > 0))
        if (!me) continue
        const [from, minor] = [...carryOffers(s, me)].find(([, v]) => v > 0)!
        const into = chain.slice(k + 1).find((x) => x.ids.includes(me) && x.ids.includes(from))
        if (!into) continue
        const frozen = (await seen(into)).frozen
        if (frozen) continue
        const { error } = await as(ORG, 'add_settlement_carryover', { p_trip_id: into.id, p_source_trip_id: t.id, p_from_user_id: from, p_to_user_id: me, p_amount: fromMinorUnits(minor, currency), p_currency: currency })
        if (error && error.hint !== 'already_carried') wrong.push({ c, k, what: 'the real call', hint: error.hint })
        if (!error) { n.carried++; await check('carried'); await settle(into); await check('paid there') }
        break
      }
    }
    console.log(n)
    expect(wrong.slice(0, 5)).toEqual([])
    expect(n.chains).toBeGreaterThanOrEqual(60)
    expect(n.offers).toBeGreaterThan(100)
    expect(n.square).toBeGreaterThan(1000)
    expect(n.carried).toBeGreaterThan(20)
    expect(n.held).toBeGreaterThan(0)
  }, 900_000)

  it('refuses a line unless both people are on both trips, whoever asks', async () => {
    const from = await seedTrip([ANNA, BEN], { status: 'trip_completed', start: -20, end: -15 })
    const e = uuid()
    await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, description, payment_date) values ($1,$2,$3,10,'GBP','r',$4)`, [e, from, ANNA, iso(-16)])
    await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,10)`, [e, BEN])
    const without = await seedTrip([ANNA], {})
    const both = await seedTrip([ANNA, BEN], {})
    for (const trip of [without, both]) await sb.admin(`insert into public.trip_participants(trip_id, user_id, role) values ($1,$2,'organizer')`, [trip, ADMIN])
    for (const who of [ORG, ADMIN]) expect(await wouldTake(who, without, from, BEN, ANNA, 1000, 'GBP')).toBe('not_allowed')
    for (const who of [ORG, ADMIN]) expect(await wouldTake(who, both, from, BEN, ANNA, 1000, 'GBP')).toBe('taken')
    // not on the trip it would come from: there is nothing there to bring
    for (const who of [ORG, ADMIN]) expect(await wouldTake(who, both, from, CAT, ANNA, 1000, 'GBP')).toBe('not_allowed')
    // somebody who left the source trip and still owes there can still have it brought over
    await sb.admin(`update public.trip_participants set active = false where trip_id = $1 and user_id = $2`, [from, BEN])
    expect(await wouldTake(ORG, both, from, BEN, ANNA, 1000, 'GBP')).toBe('taken')
    // another currency than the source counts in is no debt of that trip
    expect(await wouldTake(ORG, both, from, BEN, ANNA, 1000, 'EUR')).toBe('carry_more_than_owed')
  })

  it('refuses a balance owed only through money not yet confirmed, until it is confirmed', async () => {
    const from = await seedTrip([ANNA, BEN], { status: 'trip_completed', start: -20, end: -15 })
    const into = await seedTrip([ANNA, BEN], {})
    // no debt at all: Anna says she sent Ben £40, so £40 would go back once he confirms
    await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,40,'GBP','marked_paid',now(),$2)`, [from, ANNA, BEN])
    expect(await wouldTake(ORG, into, from, BEN, ANNA, 4000, 'GBP')).toBe('carry_more_than_owed')
    const [row] = await sb.admin<{ id: string }>(`select id from public.settlements where trip_id = $1`, [from])
    expect((await as(BEN, 'set_payment_status', { p_settlement_id: row!.id, p_from: 'marked_paid', p_to: 'confirmed', p_details: {} })).error).toBeNull()
    expect(await wouldTake(ORG, into, from, BEN, ANNA, 4000, 'GBP')).toBe('taken')
  })

  it('counts a payment sent twice once, and a frozen trip\'s old rounding as square', async () => {
    const from = await seedTrip([ANNA, BEN], { status: 'trip_completed', start: -20, end: -15 })
    const into = await seedTrip([ANNA, BEN], {})
    const spend = async (payer: string, owes: string, amount: number, currency = 'GBP', rate: number | null = null) => {
      const e = uuid()
      await sb.admin(`insert into public.expenses(id, trip_id, paid_by, amount, currency, fx_rate, description, payment_date) values ($1,$2,$3,$4,$5,$6,'r',$7)`, [e, from, payer, amount, currency, rate, iso(-16)])
      await sb.admin(`insert into public.expense_splits(expense_id, user_id, amount) values ($1,$2,$3)`, [e, owes, amount])
    }
    await spend(ANNA, BEN, 30)
    // Ben records the same thirty pounds twice: counted once, so Anna owes him nothing and he owes her nothing
    for (let i = 0; i < 2; i++) await sb.admin(`insert into public.settlements(trip_id, from_user_id, to_user_id, amount, currency, status, settled_at, created_by) values ($1,$2,$3,30,'GBP','marked_paid',now(),$2)`, [from, BEN, ANNA])
    expect(await wouldTake(ORG, into, from, ANNA, BEN, 1, 'GBP')).toBe('carry_more_than_owed')
    expect(await wouldTake(ORG, into, from, BEN, ANNA, 1, 'GBP')).toBe('carry_more_than_owed')
    // one penny left over from a foreign expense: owed while the trip is open, square once frozen, as the app shows it
    await spend(ANNA, BEN, 0.01, 'EUR', 1)
    expect(await wouldTake(ORG, into, from, BEN, ANNA, 1, 'GBP')).toBe('taken')
    await sb.admin(`update public.trips set settlement_snapshot = '{}'::jsonb where id = $1`, [from])
    expect(await wouldTake(ORG, into, from, BEN, ANNA, 1, 'GBP')).toBe('carry_more_than_owed')
  })
})
