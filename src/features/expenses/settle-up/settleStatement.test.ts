import { describe, expect, it } from 'vitest'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { isEverythingSettled } from './settleOnBehalf'
import { settleStatement } from './settleStatement'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

// Ann paid £30 for three: Ben and Cat each owe her £10.
const dinner = {
  id: 'e1', trip_id: 't', description: 'Dinner', amount: 30, currency: 'GBP', fx_rate: null, paid_by: 'ann', payment_date: '2026-09-01', ai_parsed: false, status: null,
  line_items: [], claims: [], splits: ['ann', 'ben', 'cat'].map((user_id) => ({ user_id, amount: 10 })),
} as unknown as ExpenseWithDetails

const pay = (from: string, amount: number, status: 'marked_paid' | 'confirmed') =>
  ({ id: `${from}-${amount}`, trip_id: 't', from_user_id: from, to_user_id: 'ann', amount, status, currency: 'GBP', settled_at: '2026-09-10T00:00:00Z', created_at: '2026-09-10T00:00:00Z', notes: null, payment_method: null, created_by: from }) as unknown as Settlement

function say(viewer: string, frozen: boolean, rows: Settlement[]) {
  const equation = explainMoneyPosition({ expenses: [dinner], settlements: rows, participantUserIds: ['ann', 'ben', 'cat'], currentUserId: viewer, baseCurrency: 'GBP', names: { ann: 'Ann', ben: 'Ben', cat: 'Cat' }, frozen })
  const view = buildMoneyPositionView(equation)
  return settleStatement({ equation, view, frozen, paymentsDone: isEverythingSettled(rows) })
}

// square: both paid in full. owed (Ann) and owing (Ben): only Cat has paid.
const full = (status: 'marked_paid' | 'confirmed') => [pay('ben', 10, status), pay('cat', 10, status)]
const part = (status: 'marked_paid' | 'confirmed') => [pay('cat', 10, status)]

describe('settleStatement: one statement of where the person stands', () => {
  it.each([
    // frozen, standing, payments, viewer, rows, headline, settled box
    [true, 'square', 'confirmed', 'ann', full('confirmed'), 'All square', true],
    [false, 'square', 'confirmed', 'ann', full('confirmed'), 'All square', true],
    [true, 'square', 'recorded', 'ann', full('marked_paid'), /say they've paid you/, false],
    [false, 'square', 'recorded', 'ann', full('marked_paid'), /say they've paid you/, false],
    [true, 'owed', 'confirmed', 'ann', part('confirmed'), "Balances are frozen. You're still owed £10.00.", false],
    [false, 'owed', 'confirmed', 'ann', part('confirmed'), "You're owed £10.00", false],
    [true, 'owed', 'recorded', 'ann', part('marked_paid'), /£10\.00/, false],
    [false, 'owed', 'recorded', 'ann', part('marked_paid'), /£10\.00/, false],
    [true, 'owing', 'confirmed', 'ben', part('confirmed'), 'Balances are frozen. You still owe £10.00.', false],
    [false, 'owing', 'confirmed', 'ben', part('confirmed'), 'You owe £10.00', false],
    [true, 'owing', 'recorded', 'ben', part('marked_paid'), 'You owe £10.00', false],
    [false, 'owing', 'recorded', 'ben', part('marked_paid'), 'You owe £10.00', false],
  ] as const)('frozen %s, %s, payments %s', (frozen, _standing, _status, viewer, rows, headline, settled) => {
    const out = say(viewer, frozen, [...rows])
    if (typeof headline === 'string') expect(out.headline).toBe(headline)
    else expect(out.headline).toMatch(headline)
    expect(out.showSettled).toBe(settled)
  })

  it('a trip with no money says nothing at the top', () => {
    expect(settleStatement({ equation: null, view: null, frozen: false, paymentsDone: false })).toEqual({ headline: null, note: null, showSettled: false })
  })
})
