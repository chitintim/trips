/** Every role against every payment state, as the database takes it today (round 4 migrations). */
import { describe, expect, it } from 'vitest'
import { mayRecordByHand, paymentPowers, type PaymentPowers, type PaymentViewer } from './paymentPowers'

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
const table = (archived = false) => Object.fromEntries(Object.entries(ROLES).map(([name, v]) => [name, STATES.map((s) => offered(paymentPowers(v, s, { archived, moneyLocked: archived })).join(' '))]))

describe('paymentPowers', () => {
  it('offers each role what the database accepts from it: suggested, waiting, waiting by hand, confirmed by hand', () => {
    expect(table()).toEqual({
      participant: ['', '', '', ''],
      payer: ['', 'takeBack', 'takeBack', ''],
      receiver: ['', 'confirmReceived', 'confirmReceived', 'removeConfirmed'],
      organiser: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver takeBack', 'removeConfirmed'],
      'organiser payer': ['', 'takeBack', 'takeBack', 'removeConfirmed'],
      'organiser receiver': ['recordForPayer', 'confirmReceived takeBack', 'confirmReceived takeBack', 'removeConfirmed'],
      admin: ['recordForPayer', 'confirmForReceiver takeBack', 'confirmForReceiver takeBack', 'removeConfirmed'],
      'admin payer': ['', 'takeBack', 'takeBack', 'removeConfirmed'],
      'admin receiver': ['', 'confirmReceived', 'confirmReceived takeBack', 'removeConfirmed'],
    })
  })
  it('on an archived trip leaves only the two sides their own', () => {
    const rows = table(true)
    expect(rows.organiser).toEqual(['', '', '', ''])
    expect(rows.admin).toEqual(['', '', '', ''])
    expect(rows.receiver).toEqual(['', 'confirmReceived', 'confirmReceived', ''])
  })
  it('"Record a payment" is for people on the trip', () => {
    const roster = [{ user_id: 'a', active: true }, { user_id: 'gone', active: false }]
    expect([mayRecordByHand('a', roster), mayRecordByHand('gone', roster), mayRecordByHand('admin', roster), mayRecordByHand(undefined, roster)]).toEqual([true, false, false, false])
  })
})
