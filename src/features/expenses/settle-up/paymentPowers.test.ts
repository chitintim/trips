/** Every role against every payment state, as the database takes it today (round 4 migrations). */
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
  { name: 'confirmed, by hand', status: 'confirmed', byHand: true },
]
const offered = (p: PaymentPowers) => Object.entries(p).filter(([, yes]) => yes).map(([k]) => k)
const table = (trip: PaymentTripState = {}) => Object.fromEntries(Object.entries(ROLES).map(([name, v]) => [name, STATES.map((s) => offered(paymentPowers(v, s, trip)).join(' '))]))

const REMOVE = 'removeConfirmed setBack'

describe('paymentPowers', () => {
  it('offers each role what the database accepts from it: suggested, waiting, waiting by hand, confirmed by hand', () => {
    expect(table()).toEqual({
      participant: ['', '', '', ''],
      payer: ['', 'takeBack', 'takeBack', ''],
      receiver: ['', 'confirmReceived', 'confirmReceived', REMOVE],
      organiser: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver takeBack', REMOVE],
      'organiser payer': ['', 'takeBack', 'takeBack', REMOVE],
      'organiser receiver': ['recordForPayer', 'confirmReceived takeBack', 'confirmReceived takeBack', REMOVE],
      admin: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver takeBack', REMOVE],
      'admin payer': ['', 'takeBack', 'takeBack', REMOVE],
      'admin receiver': ['', 'confirmReceived', 'confirmReceived takeBack', REMOVE],
    })
  })
  it('once frozen: listed payments are still paid, confirmed and taken back; nothing recorded by hand is removed, and nothing confirmed is set back', () => {
    expect(table({ moneyLocked: true })).toEqual({
      participant: ['', '', '', ''],
      payer: ['', 'takeBack', '', ''],
      receiver: ['', 'confirmReceived', 'confirmReceived', ''],
      organiser: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver', ''],
      'organiser payer': ['', 'takeBack', '', ''],
      'organiser receiver': ['recordForPayer', 'confirmReceived takeBack', 'confirmReceived', ''],
      admin: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver', ''],
      'admin payer': ['', 'takeBack', '', ''],
      'admin receiver': ['', 'confirmReceived', 'confirmReceived', ''],
    })
  })
  it('once archived: only the two sides, and only on a waiting payment', () => {
    const rows = table({ archived: true, moneyLocked: true })
    for (const [name, v] of Object.entries(ROLES)) {
      expect(rows[name], name).toEqual(['', v.payer ? 'takeBack' : v.receiver ? 'confirmReceived' : '', v.receiver ? 'confirmReceived' : '', ''])
    }
  })
  it('"Record a payment" is for people on the trip, while it is neither frozen nor archived', () => {
    const roster = [{ user_id: 'a', active: true }, { user_id: 'gone', active: false }]
    expect([mayRecordByHand('a', roster), mayRecordByHand('gone', roster), mayRecordByHand('admin', roster), mayRecordByHand(undefined, roster)]).toEqual([true, false, false, false])
    expect([mayRecordByHand('a', roster, { moneyLocked: true }), mayRecordByHand('a', roster, { archived: true })]).toEqual([false, false])
  })
})
