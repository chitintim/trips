/** Wording review 164, the money findings: M1, M4, M5, M6, M17. */
import { EVERYBODY_ASKED } from '../../../test/payPermit'
import { describe, expect, it } from 'vitest'
import { recordHint } from '../settle-up/recordPaymentLogic'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { payLine } from '../../today/lib/costSoFar'
import { buildStatement } from '../settle-up/statement/buildStatement'
import { statementRows, statementStands } from '../settle-up/statement/statementCsv'
import { paymentWaitingFor } from './heldWords'
import { computeInfo, computeTodos } from '../../../lib/todos/computeTodos'
import { unblocksLabel } from '../../../lib/todos/copy'
import type { TripSnapshot } from '../../../lib/todos/types'

const people = ['priya', 'olivia', 'ben']
const names = { priya: 'Priya', olivia: 'Olivia', ben: 'Ben' }
const room = (share: number) => ({ id: 'e', trip_id: 't', description: 'Room', amount: share * 2, currency: 'GBP', fx_rate: null, paid_by: 'olivia', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'olivia', amount: share }, { user_id: 'priya', amount: share }] })
const sent = (id: string, from: string, to: string, amount: number) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: '2027-03-05T10:00:00Z', settled_at: '2027-03-05T10:00:00Z', receipt_disputed_at: null, notes: null })

const view = (settlements: unknown[]) => {
  const equation = explainMoneyPosition({ expenses: [room(100)] as never, settlements: settlements as never, participantUserIds: people, currentUserId: 'priya', baseCurrency: 'GBP', names })
  return { equation, view: buildMoneyPositionView(equation) }
}
const COUNTING = 'counting the £40.00 Olivia says they sent you. Check that in Money before you pay.'

describe('M6: a person who really owes and has unconfirmed money coming in', () => {
  const one = [sent('a', 'olivia', 'priya', 40)]
  it('is told the figure counts it and to check it first', () => {
    const { equation, view: v } = view(one)
    expect(v.headline).toBe('You owe £140.00')
    expect(v.check).toBe(`C${COUNTING.slice(1)}`)
    for (const frozen of [true, false]) {
      expect(payLine({ position: { kind: equation.headline.kind, view: v, hasExpenses: true, gate: equation.gate }, frozen }).text).toBe(`You owe £140.00, ${COUNTING}`)
    }
  })
  it('reads two senders', () => {
    const { view: v } = view([...one, sent('b', 'ben', 'priya', 25)])
    expect(v.check).toBe('Counting the £65.00 Olivia and Ben say they sent you. Check that in Money before you pay.')
  })
  it('says nothing of it to somebody with nothing coming in', () => {
    expect(view([]).view.check).toBeNull()
  })
  it('is said by the to-do and the line under the to-dos', () => {
    const trip = { id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', confirmation_enabled: false }
    const participants = people.map((id) => ({ user_id: id, role: 'participant', active: true, confirmation_status: 'confirmed', user: { full_name: names[id as 'ben'] } }))
    const snap = (frozen: boolean) => ({ trip: { ...trip, settlement_snapshot: frozen ? {} : null }, participants, allParticipants: participants, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses: [room(100)], settlements: one, travelEvents: [], bookings: [], asks: EVERYBODY_ASKED, balances: { priya: -140, olivia: 140, ben: 0 } }) as unknown as TripSnapshot
    const now = new Date('2027-03-20T09:00:00Z')
    expect(computeInfo(snap(false), 'priya', now).map((i) => i.text)).toEqual([`You owe £140.00, ${COUNTING}`])
    expect(computeTodos(snap(true), 'priya', now).filter((t) => t.kind === 'pay').map((t) => t.subtitle)).toEqual([`C${COUNTING.slice(1)}`])
  })
})

describe('M1: recording a payment', () => {
  it('says it counts at once', () => {
    expect(recordHint('i_paid', 'Olivia')).toBe("We'll email Olivia to ask them to confirm it arrived. It counts from now, shown as not confirmed yet.")
  })
})

describe('M5: the statement after sending too much', () => {
  const statement = buildStatement({ userId: 'priya', expenses: [room(100)] as never, settlements: [sent('a', 'priya', 'olivia', 150)] as never, participantIds: people, baseCurrency: 'GBP', nameOf: (id) => names[id as 'ben'] })
  it('reads as Money does', () => {
    expect(view([sent('a', 'priya', 'olivia', 150)]).view.headline).toBe("You've sent £50.00 more than you owe")
    expect(statementStands(statement, null)).toEqual({ headline: "You've sent £50.00 more than you owe", line: "It's owed back to you once Olivia confirms it arrived." })
    expect(statementRows(statement, null).slice(-1)[0]!.label).toBe('More than you owed')
    expect(statementStands(statement, 'Priya')).toEqual({ headline: 'Priya has sent £50.00 more than they owe', line: null })
  })
})

describe('M17: a payment somebody has said has not arrived', () => {
  it('is never said to be waiting on a confirm', () => {
    expect(paymentWaitingFor('Anna')).toBe("A payment to Anna isn't confirmed yet")
    expect(paymentWaitingFor('Anna', true)).toBe("Anna says a payment hasn't arrived. It needs sorting out first")
    expect(paymentWaitingFor('you', true)).toBe("You've said a payment hasn't arrived. It needs sorting out first")
    expect(unblocksLabel(1, 1)).toBe('1 person has a payment not confirmed yet')
    expect(unblocksLabel(3, 2)).toBe('1 person has something to pay, 2 have a payment not confirmed yet')
  })
})
