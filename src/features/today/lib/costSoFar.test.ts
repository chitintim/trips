import { describe, expect, it } from 'vitest'
import { buildYourCost, type YourCostInput } from '../../../lib/cost/yourCost'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { formatMoney } from '../../../lib/money/format'
import { buildMoneyPositionView } from '../../expenses/money-space/moneyPositionView'
import { computeBalances } from '../../expenses/lib/balances'
import { loggedFigure, payLine, plannedFigure, stillPlanned } from './costSoFar'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const expense = (id: string, amount: number, over: Record<string, unknown> = {}) =>
  ({ id, trip_id: 't', description: id, amount, currency: 'GBP', fx_rate: null, paid_by: 'a', status: null, option_id: null, booking_id: null, category: 'food', line_items: [], claims: [], payment_date: '2027-03-02', splits: [{ user_id: 'a', amount: amount / 2 }, { user_id: 'b', amount: amount / 2 }], ...over }) as unknown as ExpenseWithDetails

const sections = [
  { id: 'stay', title: 'Where we stay', section_type: 'accommodation', status: 'completed', metadata: null, voting_method: 'single', options: [{ id: 'lodge', title: 'Lodge', price: 500, currency: 'GBP', price_type: 'per_person_fixed' }] },
  { id: 'ski', title: 'Lesson', section_type: 'activities', status: 'completed', metadata: { cost_scope: 'everyone' }, voting_method: 'single', options: [{ id: 'lesson', title: 'Lesson', price: 150, currency: 'GBP', price_type: 'per_person_fixed' }] },
] as unknown as YourCostInput['sections']
const votes = [
  { option_id: 'lodge', user_id: 'a' },
  { option_id: 'lesson', user_id: 'a' },
]

const model = (expenses: ExpenseWithDetails[]) =>
  buildYourCost({ trip: { start_date: '2027-03-01', end_date: '2027-03-08', status: 'booking_details', base_currency: 'GBP' }, userId: 'b', headcount: 2, sections, votes, expenses, participantUserIds: ['a', 'b'], now: '2027-02-01' })
const planned = (expenses: ExpenseWithDetails[]) => stillPlanned(model(expenses), { expenses, bookings: [], sections: sections as never, events: [] })

describe('what is still only planned', () => {
  it('is the whole plan before anything is logged, and says "About … for you"', () => {
    expect(plannedFigure(model([]))).toBe('About £650 for you')
    expect(planned([])).toEqual({ text: 'About £650 more is planned', unsure: false })
  })

  it('leaves out what is tied to an expense', () => {
    const lodge = expense('lodge', 1000, { option_id: 'lodge', category: 'accommodation' })
    expect(planned([lodge])).toEqual({ text: 'About £150 more is planned', unsure: false })
    expect(planned([lodge, expense('lesson', 300, { option_id: 'lesson', category: 'activities' })])).toEqual({ text: null, unsure: false })
  })

  it('gives no figure when a loose expense could be the same cost', () => {
    expect(planned([expense('cabin', 900, { category: 'accommodation' })])).toEqual({ text: null, unsure: true })
    expect(planned([expense('stuff', 9, { category: 'other' })])).toEqual({ text: null, unsure: true })
    expect(planned([expense('ramen', 20)])).toEqual({ text: 'About £650 more is planned', unsure: false })
  })
})

/** A small deterministic generator: the same ledgers every run. */
function ledger(seed: number, currency: string, exponent: number) {
  let x = seed
  const next = (n: number) => (x = (x * 48271) % 2147483647) % n
  const people = ['a', 'b', 'c', 'gone']
  return Array.from({ length: 1 + next(12) }, (_, i) => {
    const each = (1 + next(100000)) / 10 ** exponent
    const inIt = people.filter(() => next(3) > 0)
    const who = inIt.length > 0 ? inIt : ['b']
    return expense(`e${i}`, Number((each * who.length).toFixed(exponent)), { currency, paid_by: people[next(4)], splits: who.map((user_id) => ({ user_id, amount: each, split_type: 'equal' })) })
  })
}

describe.each([
  ['GBP', 2],
  ['JPY', 0],
  ['KWD', 3],
])('the logged figure in %s', (currency, exponent) => {
  it('is the share Money prints, over generated ledgers (with somebody who has left)', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const expenses = ledger(seed, currency, exponent)
      // "gone" is on expenses but is no longer on the trip.
      const eq = explainMoneyPosition({ expenses, settlements: [], participantUserIds: ['a', 'b', 'c'], currentUserId: 'b', baseCurrency: currency })
      if (eq.share === 0) continue
      const onMoney = buildMoneyPositionView(eq).rows.find((r) => r.key === 'share')!.amount
      expect(loggedFigure(eq.share, currency)).toBe(`${onMoney} so far`)
      const byHand = computeBalances(expenses, [], ['a', 'b', 'c', 'gone'], currency).balances.find((b) => b.userId === 'b')!.totalOwedMinor
      expect(Math.round(eq.share * 10 ** exponent)).toBe(byHand)
      expect(onMoney).toBe(formatMoney(eq.share, currency, { mode: 'exact' }))
    }
  })
})

describe('when to pay', () => {
  const at = (kind: string, headline: string, hasExpenses = true, square = false) => ({ kind, view: { headline, square }, hasExpenses })
  const base = { frozen: false, organisers: ['Olivia', 'Marcus'], viewerOrganises: false }

  it('quotes Money’s figure and says who freezes', () => {
    expect(payLine({ ...base, position: at('owe', 'You owe £1,205.45') })).toEqual({ text: 'You owe £1,205.45. Pay any time, or once Olivia or Marcus freezes balances', owes: true })
    expect(payLine({ ...base, viewerOrganises: true, position: at('owe', 'You owe £3.00') }).text).toBe('You owe £3.00. Pay any time, or once you freeze balances')
    expect(payLine({ ...base, organisers: [], position: at('owe', 'You owe £3.00') }).text).toBe('You owe £3.00. Pay any time, or once the organiser freezes balances')
  })

  it('has nothing to ask when nothing is owed', () => {
    expect(payLine({ ...base, position: at('settled', 'All square', false, true) }).text).toBe('Nothing to pay yet')
    expect(payLine({ ...base, position: at('settled', 'All square', true, true) }).text).toBe('All square. Nothing to pay.')
    expect(payLine({ ...base, position: at('owed', 'You’re owed £4.00') }).text).toBe('You’re owed £4.00. Nothing to pay.')
    expect(payLine({ ...base, position: at('sent_waiting', '£4.00 sent — waiting for Sam to confirm') }).owes).toBe(false)
  })
})
