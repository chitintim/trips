/**
 * What Settle up says about where the person stands: one statement, from the same figures as the Money header
 * (`explainMoneyPosition`). The payment rows can all be confirmed while those figures say money is still outstanding (a
 * frozen trip whose payments don't cover every balance), and then "Everything is settled" must not be said. Words only:
 * nothing is worked out here.
 */
import { formatMoney } from '../../../lib/money/format'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'
import type { MoneyPositionView } from '../money-space/moneyPositionView'

export interface SettleStatement {
  /** The line at the top of the sheet, or null when there is no money on the trip. */
  headline: string | null
  note: string | null
  /** The "Everything is settled" box. */
  showSettled: boolean
}

export function settleStatement(input: {
  equation: MoneyEquation | null
  view: MoneyPositionView | null
  frozen: boolean
  /** Every current payment row is confirmed (and, unless frozen, nothing is suggested). */
  paymentsDone: boolean
}): SettleStatement {
  const { equation, view, frozen, paymentsDone } = input
  if (!equation || !view) return { headline: null, note: null, showSettled: paymentsDone }
  const showSettled = paymentsDone && view.square
  const kind = equation.headline.kind
  if (frozen && paymentsDone && (kind === 'owe' || kind === 'owed')) {
    const amount = formatMoney(equation.headline.amount, equation.currency, { mode: 'exact' })
    return {
      headline: `Balances are frozen. ${kind === 'owed' ? `You're still owed ${amount}` : `You still owe ${amount}`}.`,
      note: "The payments listed here don't cover this.",
      showSettled,
    }
  }
  return { headline: view.square ? 'All square' : view.headline, note: view.note, showSettled }
}
