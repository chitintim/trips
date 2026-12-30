/** Every role against every payment state, as the database takes it (round 4 migrations). supabase/tests/contract/paymentPowers.test.ts holds the two together. */
import { describe, expect, it } from 'vitest'
import { mayRecordByHand, paymentPowers, type PaymentPowers, type PaymentTripState, type PaymentViewer } from './paymentPowers'

const who = (o: Partial<PaymentViewer>): PaymentViewer => ({ payer: false, receiver: false, organiser: false, siteAdmin: false, ...o })
const ROLES: Record<string, PaymentViewer> = {
  participant: who({}),
  payer: who({ payer: true }),
  receiver: who({ receiver: true }),
  organiser: who({ organiser: true }),
  'organiser payer': who({ organiser: true, payer: true }),
  'organiser receiver': who({ organiser: true, receiver: true }),
  admin: who({ siteAdmin: true }),
  'admin payer': who({ siteAdmin: true, payer: true }),
  'admin receiver': who({ siteAdmin: true, receiver: true }),
}
const STATES = [
  { name: 'suggested', status: 'suggested' },
  { name: 'waiting', status: 'marked_paid' },
  { name: 'waiting, by hand', status: 'marked_paid', byHand: true },
  { name: 'confirmed', status: 'confirmed' },
  { name: 'confirmed, by hand', status: 'confirmed', byHand: true },
]
const offered = (p: PaymentPowers) => Object.entries(p).filter(([, yes]) => yes).map(([k]) => k).join(' ')
const table = (trip: PaymentTripState = {}) => Object.fromEntries(Object.entries(ROLES).map(([name, v]) => [name, STATES.map((s) => offered(paymentPowers(v, s, trip)))]))

const REMOVE = 'removeConfirmed setBack'
/** A site admin has exactly an organiser's payment powers, also where they are a side of the payment: the three pairs of rows are the same. */
const rows = <T>(r: { participant: T; payer: T; receiver: T; organiser: T; organiserPayer: T; organiserReceiver: T }) => ({
  participant: r.participant,
  payer: r.payer,
  receiver: r.receiver,
  organiser: r.organiser,
  'organiser payer': r.organiserPayer,
  'organiser receiver': r.organiserReceiver,
  admin: r.organiser,
  'admin payer': r.organiserPayer,
  'admin receiver': r.organiserReceiver,
})
const NONE = ['', '', '', '', '']

describe('paymentPowers', () => {
  it('offers each role what the database accepts from it: suggested, waiting, waiting by hand, confirmed, confirmed by hand', () => {
    expect(table()).toEqual(
      rows({
        participant: NONE,
        payer: ['', 'takeBack', 'takeBack', '', ''],
        receiver: ['', 'confirmReceived', 'confirmReceived', 'setBack', REMOVE],
        organiser: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver takeBack', 'setBack', REMOVE],
        organiserPayer: ['', 'takeBack', 'takeBack', 'setBack', REMOVE],
        organiserReceiver: ['recordForPayer', 'confirmReceived takeBack', 'confirmReceived takeBack', 'setBack', REMOVE],
      })
    )
  })
  it('once frozen: listed payments are still paid, confirmed and taken back; nothing recorded by hand is removed, and nothing confirmed is set back', () => {
    expect(table({ moneyLocked: true })).toEqual(
      rows({
        participant: NONE,
        payer: ['', 'takeBack', '', '', ''],
        receiver: ['', 'confirmReceived', 'confirmReceived', '', ''],
        organiser: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver', '', ''],
        organiserPayer: ['', 'takeBack', '', '', ''],
        organiserReceiver: ['recordForPayer', 'confirmReceived takeBack', 'confirmReceived', '', ''],
      })
    )
  })
  it('once archived: only a payment already marked as paid is answered: confirmed, or taken back where it is a listed one', () => {
    expect(table({ archived: true, moneyLocked: true })).toEqual(
      rows({
        participant: NONE,
        payer: ['', 'takeBack', '', '', ''],
        receiver: ['', 'confirmReceived', 'confirmReceived', '', ''],
        organiser: ['', 'confirmForReceiver takeBack', 'confirmForReceiver', '', ''],
        organiserPayer: ['', 'takeBack', '', '', ''],
        organiserReceiver: ['', 'confirmReceived takeBack', 'confirmReceived', '', ''],
      })
    )
  })
  it('"Record a payment" is for people on the trip, while it is neither frozen nor archived', () => {
    const roster = [{ user_id: 'a', active: true }, { user_id: 'gone', active: false }]
    expect([mayRecordByHand('a', roster), mayRecordByHand('gone', roster), mayRecordByHand('admin', roster), mayRecordByHand(undefined, roster)]).toEqual([true, false, false, false])
    expect([mayRecordByHand('a', roster, { moneyLocked: true }), mayRecordByHand('a', roster, { archived: true })]).toEqual([false, false])
  })
})
