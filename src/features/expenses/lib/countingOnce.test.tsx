/**
 * Money coming in that is inside a figure is said once on Money and on Settle up, which hold the card to answer it (triage F5); the statement does
 * not send anybody to "Money" from inside it; after a freeze the listed amounts say what is not in them (review 166 M1).
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MoneyPositionHeader } from '../money-space/MoneyPositionHeader'
import { explainMoneyPosition } from '../../../lib/cost/moneyEquation'
import { buildMoneyPositionView } from '../money-space/moneyPositionView'
import { settleStatement } from '../settle-up/settleStatement'
import { statementStands } from '../settle-up/statement/statementCsv'
import { buildStatement } from '../settle-up/statement/buildStatement'

const people = ['priya', 'olivia', 'cal'].map((id) => ({ user_id: id, role: 'participant', active: true, user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } }))
const expenses = [{ id: 'e', trip_id: 't', description: 'Room', amount: 200, currency: 'GBP', fx_rate: null, paid_by: 'olivia', status: null, ai_parsed: false, payment_date: '2027-03-02', line_items: [], claims: [], splits: [{ user_id: 'olivia', amount: 100 }, { user_id: 'priya', amount: 100 }] }]
const row = (id: string, from: string, to: string, amount: number, status: string, at: string) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status, created_at: at, settled_at: at, receipt_disputed_at: null, notes: null, payment_method: null })
const coming = row('a', 'olivia', 'priya', 40, 'marked_paid', '2027-03-12T00:00:00Z')

const see = (settlements: unknown[], frozen: boolean) => {
  const equation = explainMoneyPosition({ expenses: expenses as never, settlements: settlements as never, participantUserIds: ['priya', 'olivia', 'cal'], currentUserId: 'priya', baseCurrency: 'GBP', names: { olivia: 'Olivia' }, frozen })
  const view = buildMoneyPositionView(equation)
  const money = renderToStaticMarkup(<MoneyPositionHeader expenses={expenses as never} settlements={settlements as never} participants={people as never} currentUserId="priya" baseCurrency="GBP" frozen={frozen} onSettleUp={() => {}} onSeeMyBreakdown={() => {}} />).replace(/&#x27;/g, "'")
  return { money, settle: settleStatement({ equation, view, frozen, paymentsDone: false }).lines.join(' ') }
}

describe('counted money is said once', () => {
  it('not on Money or Settle up as a second sentence that points at Money', () => {
    const t = see([coming], false)
    for (const where of [t.money, t.settle]) {
      expect(where).toContain('Olivia says they sent you')
      expect(where).not.toMatch(/Counting|Check that in Money/)
    }
  })

  it('the statement says to check it, without naming Money', () => {
    const statement = buildStatement({ userId: 'priya', expenses: expenses as never, settlements: [coming] as never, carryovers: [], participantIds: ['priya', 'olivia', 'cal'], baseCurrency: 'GBP', nameOf: () => 'Olivia', frozen: false })
    expect(statementStands(statement, null).line).toBe('Counting the £40.00 Olivia says they sent you. Check that before you pay.')
  })

  it('after a freeze, beside the listed amount, what to do now (triage A4)', () => {
    const t = see([row('l', 'priya', 'olivia', 100, 'suggested', '2027-03-10T00:00:00Z'), coming], true)
    for (const where of [t.money, t.settle]) {
      expect(where).toContain("Olivia says they sent you £40.00. Pay what's listed as it is; the £40.00 is separate and waits for you to confirm it.")
      expect(where).not.toMatch(/Counting/)
    }
  })

  it('and does not ask somebody with nothing listed to pay what is listed', () => {
    const t = see([row('l', 'cal', 'olivia', 1, 'suggested', '2027-03-10T00:00:00Z'), coming], true)
    expect(t.settle).toContain("Olivia says they sent you £40.00. That isn't in the list of payments.")
    expect(t.settle).not.toContain("what's listed")
  })
})
