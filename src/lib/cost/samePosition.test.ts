/** One debt, said by the two calculations that draw it: Money's headline (and "How this adds up", Today, Your cost) and Settle up. */
import { describe, expect, it } from 'vitest'
import { explainMoneyPosition } from './moneyEquation'
import { computeRemainingSuggestions } from '../../features/expenses/settle-up/settleUpLogic'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import type { Settlement } from '../queries/useSettlements'

// Alex owes Me £100: I paid £200 for the two of us.
const hotel = {
  id: 'hotel', trip_id: 't', description: 'Hotel', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'me', payment_date: '2026-09-01', ai_parsed: false,
  status: null, line_items: [], claims: [], splits: [{ user_id: 'me', amount: 100 }, { user_id: 'alex', amount: 100 }],
} as unknown as ExpenseWithDetails

const pay = (from: string, to: string, amount: number, status: string) =>
  ({ id: `${from}-${amount}-${status}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, status, currency: 'GBP', settled_at: null, created_at: '2026-09-10T00:00:00Z', notes: null, payment_method: null, created_by: from }) as unknown as Settlement

const people = [{ userId: 'me', name: 'Me' }, { userId: 'alex', name: 'Alex' }]
const headline = (s: Settlement[]) => explainMoneyPosition({ expenses: [hotel], settlements: s, participantUserIds: ['me', 'alex'], currentUserId: 'alex', baseCurrency: 'GBP' }).headline
const settleUp = (s: Settlement[]) => computeRemainingSuggestions([hotel], s, people as never, 'GBP', true).map((t) => [t.from, t.to, t.amount])

describe('the ordinary cases say one figure', () => {
  it.each([
    ['nothing paid', [], 100],
    ['part received', [pay('alex', 'me', 40, 'confirmed')], 60],
    ['part sent and waiting', [pay('alex', 'me', 40, 'marked_paid')], 60],
  ])('%s', (_name, settlements, owed) => {
    expect(headline(settlements)).toMatchObject({ kind: 'owe', amount: owed })
    expect(settleUp(settlements)).toEqual([['alex', 'me', owed]])
  })
})

/*
 * A KNOWN FAULT, ruled in .claude/improvement-push/review/115-lead-rulings-round3.md section 1: a payment waiting in the OTHER direction
 * is counted by Settle up and ignored by the headline. The ruled figure is £140. When the money package lands, `it.fails` starts to
 * fail: change it to `it`.
 */
describe('a payment waiting in the reverse direction (115 §1)', () => {
  const reverse = [pay('me', 'alex', 40, 'marked_paid')]

  it('Settle up counts it', () => {
    expect(settleUp(reverse)).toEqual([['alex', 'me', 140]])
  })

  it.fails('the headline says the same figure', () => {
    expect(headline(reverse)).toMatchObject({ kind: 'owe', amount: 140 })
  })
})
