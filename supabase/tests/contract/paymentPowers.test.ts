/**
 * What Settle up offers on a payment (paymentPowers) against what the database accepts, cell by cell: every role, every payment state, on an open, a frozen
 * and an archived trip. Every call is made in every cell, as that person, and undone: none is inferred from the state or the role. What the database did is
 * compared with what the app's table implies for that call.
 *
 * A change of the AMOUNT is in no screen and so not in the app's table: its cells state the rule (ruling 182: a site admin has exactly an organiser's powers over a
 * payment, no more, so nobody changes a confirmed amount). It is tried twice: the direct table update as the client library sends it (row security first), and the
 * guard alone (the database owner with that person's claims), which is what an update that gets past row security meets. Everything is run without the money
 * lockdown, which is how live is today, and again with it.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { paymentPowers, type PaymentViewer } from '../../../src/features/expenses/settle-up/paymentPowers'
import { ADMIN, ANNA, BEN, CAT, DAN, ORG, buildWorldWithout, sb, seedTrip, uuid } from './world'

let lockMoney: () => Promise<void>
beforeAll(async () => {
  lockMoney = await buildWorldWithout('money_lockdown')
})

interface Who { name: string; uid: string; side?: 'payer' | 'receiver'; organiser?: boolean; admin?: boolean; offTrip?: boolean; left?: boolean }
// ANNA pays BEN unless the person looking is one of the two
const PEOPLE: Who[] = [
  { name: 'participant', uid: CAT },
  { name: 'payer', uid: ANNA, side: 'payer' },
  { name: 'receiver', uid: BEN, side: 'receiver' },
  { name: 'organiser', uid: ORG, organiser: true },
  { name: 'organiser payer', uid: ORG, organiser: true, side: 'payer' },
  { name: 'organiser receiver', uid: ORG, organiser: true, side: 'receiver' },
  { name: 'admin', uid: ADMIN, admin: true },
  { name: 'admin payer', uid: ADMIN, admin: true, side: 'payer' },
  { name: 'admin receiver', uid: ADMIN, admin: true, side: 'receiver' },
  { name: 'admin off the trip', uid: ADMIN, admin: true, offTrip: true },
  { name: 'somebody who left', uid: DAN, left: true },
  { name: 'payer who left', uid: ANNA, side: 'payer', left: true },
  { name: 'receiver who left', uid: BEN, side: 'receiver', left: true },
]
const STATES = [
  { status: 'suggested', byHand: false },
  { status: 'marked_paid', byHand: false },
  { status: 'marked_paid', byHand: true },
  { status: 'confirmed', byHand: false },
  { status: 'confirmed', byHand: true },
]

/** Did the database take this call from this person, and did it write anything? Made and undone. A refusal, or a call that changes nothing, is a "no". */
async function accepts(uid: string, id: string, sql: string, params: unknown[], as: 'authenticated' | 'owner' = 'authenticated') {
  const row = async () => JSON.stringify(await sb.admin(`select * from public.settlements where id = $1`, [id]))
  await sb.admin(`begin`)
  try {
    const before = await row()
    await sb.admin(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
    if (as === 'authenticated') await sb.admin(`set local role authenticated`)
    await sb.admin(sql, params)
    await sb.admin(`reset role`)
    return (await row()) !== before
  } catch {
    return false
  } finally {
    await sb.admin(`rollback`)
  }
}

describe.each(['before', 'after'])('%s the money lockdown', (lockdown) => {
beforeAll(async () => {
  if (lockdown === 'after') await lockMoney()
})

describe.each(['open', 'frozen', 'archived'])('on an %s trip the app offers what the database accepts', (state) => {
  it.each(PEOPLE)('$name', async (who) => {
    const trip = await seedTrip(who.admin && !who.offTrip ? [ANNA, BEN, CAT, DAN, ADMIN] : [ANNA, BEN, CAT, DAN])
    const from = who.side === 'payer' ? who.uid : ANNA
    const to = who.side === 'receiver' ? who.uid : BEN
    const made: string[] = []
    for (const s of STATES) {
      const id = uuid()
      await sb.admin(
        `insert into public.settlements(id, trip_id, from_user_id, to_user_id, amount, currency, status, created_by, settled_at, recorded_adhoc) values ($1, $2, $3, $4, 5, 'GBP', $5, $6, now(), $7)`,
        [id, trip, from, to, s.status, CAT, s.byHand]
      )
      made.push(id)
    }
    if (state === 'frozen') await sb.admin(`update public.trips set settlement_snapshot = '{"transactions":[]}'::jsonb where id = $1`, [trip])
    if (state === 'archived') {
      await sb.admin(`begin`)
      await sb.admin(`select set_config('app.trip_lifecycle', '1', true)`)
      await sb.admin(`update public.trips set archived_at = now() where id = $1`, [trip])
      await sb.admin(`commit`)
    }
    if (who.left) {
      await sb.admin(`begin`)
      await sb.admin(`select set_config('app.trip_lifecycle', '1', true)`)
      await sb.admin(`update public.trip_participants set active = false, left_at = now() where trip_id = $1 and user_id = $2`, [trip, who.uid])
      await sb.admin(`commit`)
    }
    const viewer: PaymentViewer = { payer: who.side === 'payer', receiver: who.side === 'receiver', organiser: !!who.organiser, siteAdmin: !!who.admin }
    for (const [k, s] of STATES.entries()) {
      const id = made[k]
      const set = (next: string) => accepts(who.uid, id, `select public.set_payment_status($1, $2, $3)`, [id, s.status, next])
      const did: Record<string, boolean> = {}
      for (const next of ['suggested', 'marked_paid', 'confirmed']) if (next !== s.status) did[`to ${next}`] = await set(next)
      did.remove = await accepts(who.uid, id, `select public.delete_recorded_payment($1)`, [id])

      const app = paymentPowers(viewer, s, { archived: state === 'archived', moneyLocked: state !== 'open' })
      const cell = `${state}, ${who.name}, ${s.status}${s.byHand ? ' by hand' : ''}`
      const byHand = !!s.byHand
      const manages = viewer.organiser || viewer.siteAdmin
      const want: Record<string, boolean> = {
        suggested: {
          // the payer's own "Mark paid" is their own button (not on an archived trip, which offers no paying); "on somebody's behalf" is for somebody who
          // may also record it as received
          'to marked_paid': app.recordForPayer || (viewer.payer && state !== 'archived'),
          'to confirmed': app.recordForPayer,
          remove: false,
        },
        marked_paid: {
          // one recorded by hand has no suggestion to go back to: it is taken back by removing it
          'to suggested': app.takeBack && !byHand,
          'to confirmed': app.confirmReceived || app.confirmForReceiver,
          remove: app.takeBack && byHand,
        },
        confirmed: {
          // all the way back to "to pay": the organiser's set back, which the receiver alone does not have
          'to suggested': app.setBack && manages && !byHand,
          'to marked_paid': app.setBack,
          remove: app.removeConfirmed,
        },
      }[s.status]!
      // somebody who left is offered nothing and takes nothing
      expect(did, cell).toEqual(who.left ? Object.fromEntries(Object.keys(want).map((k) => [k, false])) : want)

      const amount = `update public.settlements set amount = 6 where id = $1`
      const byGuard = manages && !who.left && s.status !== 'confirmed' && state !== 'archived'
      expect(
        { api: await accepts(who.uid, id, amount, [id]), guard: await accepts(who.uid, id, amount, [id], 'owner') },
        `${cell}: change the amount`
      ).toEqual({ api: byGuard && lockdown === 'before' && !who.offTrip, guard: byGuard })
      if (who.left) continue
      // an action is offered only in the state it belongs to, and the two confirmations only to the person each is for
      expect(
        {
          confirmReceived: app.confirmReceived && !(s.status === 'marked_paid' && viewer.receiver),
          confirmForReceiver: app.confirmForReceiver && !(s.status === 'marked_paid' && !viewer.receiver),
          recordForPayer: app.recordForPayer && s.status !== 'suggested',
          takeBack: app.takeBack && s.status !== 'marked_paid',
          removeConfirmed: app.removeConfirmed && !(s.status === 'confirmed' && byHand),
          setBack: app.setBack && s.status !== 'confirmed',
        },
        `${cell}: offered where it does not belong`
      ).toEqual({ confirmReceived: false, confirmForReceiver: false, recordForPayer: false, takeBack: false, removeConfirmed: false, setBack: false })
    }
  })
})
})
