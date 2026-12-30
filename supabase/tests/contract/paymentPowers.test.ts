/**
 * What Settle up offers on a payment (paymentPowers) against what the database accepts, cell by cell: every role, every payment state, on an open, a frozen
 * and an archived trip. Nothing here states an expected answer: each call is made as that person, undone, and compared with the app's table.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { paymentPowers, type PaymentViewer } from '../../../src/features/expenses/settle-up/paymentPowers'
import { ADMIN, ANNA, BEN, CAT, ORG, buildWorld, sb, seedTrip, uuid } from './world'

beforeAll(buildWorld)

interface Who { name: string; uid: string; side?: 'payer' | 'receiver'; organiser?: boolean; admin?: boolean; offTrip?: boolean }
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
]
const STATES = [
  { status: 'suggested', byHand: false },
  { status: 'marked_paid', byHand: false },
  { status: 'marked_paid', byHand: true },
  { status: 'confirmed', byHand: false },
  { status: 'confirmed', byHand: true },
]

/** Would the database take this call from this person? Made and undone. */
async function accepts(uid: string, sql: string, params: unknown[]) {
  await sb.admin(`begin`)
  try {
    await sb.admin(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('request.jwt.claim.role', 'authenticated', true)`, [JSON.stringify({ sub: uid, role: 'authenticated' }), uid])
    await sb.admin(`set local role authenticated`)
    await sb.admin(sql, params)
    return true
  } catch {
    return false
  } finally {
    await sb.admin(`rollback`)
  }
}

describe.each(['open', 'frozen', 'archived'])('on an %s trip the app offers what the database accepts', (state) => {
  it.each(PEOPLE)('$name', async (who) => {
    const trip = await seedTrip(who.admin && !who.offTrip ? [ANNA, BEN, CAT, ADMIN] : [ANNA, BEN, CAT])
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
    const viewer: PaymentViewer = { payer: who.side === 'payer', receiver: who.side === 'receiver', organiser: !!who.organiser, siteAdmin: !!who.admin }
    for (const [k, s] of STATES.entries()) {
      const id = made[k]
      const set = (next: string) => accepts(who.uid, `select public.set_payment_status($1, $2, $3)`, [id, s.status, next])
      const remove = () => accepts(who.uid, `select public.delete_recorded_payment($1)`, [id])
      const got = {
        confirmReceived: s.status === 'marked_paid' && viewer.receiver && (await set('confirmed')),
        // "on somebody's behalf": the payer's own "Mark paid" is their own button, and only somebody who may also record it as received has these two
        recordForPayer: s.status === 'suggested' && (await set('confirmed')),
        confirmForReceiver: s.status === 'marked_paid' && !viewer.receiver && (await set('confirmed')),
        takeBack: s.status === 'marked_paid' && (s.byHand ? await remove() : await set('suggested')),
        removeConfirmed: s.status === 'confirmed' && s.byHand && (await remove()),
        setBack: s.status === 'confirmed' && (await set('marked_paid')),
      }
      const app = paymentPowers(viewer, s, { archived: state === 'archived', moneyLocked: state !== 'open' })
      expect(app, `${state}, ${who.name}, ${s.status}${s.byHand ? ' by hand' : ''}`).toEqual(got)
      if (app.recordForPayer) expect(await set('marked_paid'), `${state}, ${who.name}: record as paid`).toBe(true)
    }
  })
})
