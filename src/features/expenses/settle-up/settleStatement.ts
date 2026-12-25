/**
 * What Settle up says about where the person stands: one statement, from the same figures as the Money header
 * (`explainMoneyPosition`). The payment rows can all be confirmed while those figures say money is still outstanding (a
 * frozen trip whose payments don't cover every balance), and then "Everything is settled" must not be said. Words only:
 * nothing is worked out here.
 */
import { formatMoney } from '../../../lib/money/format'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'
import type { MoneyPositionView } from '../money-space/moneyPositionView'
import { positionParagraphs } from '../money-space/positionSentence'

export interface SettleStatement {
  /** The line at the top of the sheet, or null when there is no money on the trip. */
  headline: string | null
  /** Under it, in reading order: what was paid and your part, other trips, why, what next (141 section 1.3). */
  lines: string[]
  /** The "Everything is settled" box. */
  showSettled: boolean
}

export function settleStatement(input: {
  equation: MoneyEquation | null
  view: MoneyPositionView | null
  frozen: boolean
  /** Every current payment row is confirmed (and, unless frozen, nothing is suggested). */
  paymentsDone: boolean
  /** Who to ask to bring a frozen list up to date: "Olivia", "Olivia or Marcus". */
  ask?: string | null
}): SettleStatement {
  const { equation, view, frozen, paymentsDone, ask } = input
  if (!equation || !view) return { headline: null, lines: [], showSettled: paymentsDone }
  const showSettled = paymentsDone && view.square
  const kind = equation.headline.kind
  if (frozen && paymentsDone && !view.held && (kind === 'owe' || kind === 'owed')) {
    const amount = formatMoney(equation.headline.amount, equation.currency, { mode: 'exact' })
    return {
      headline: kind === 'owed' ? `You're still owed ${amount}` : `You still owe ${amount}`,
      lines: [`The payments below were worked out before something changed, so they don't cover it. Ask ${ask || 'an organiser'} to bring them up to date.`],
      showSettled,
    }
  }
  if (view.square) return { headline: 'All square', lines: view.why ? [view.why] : [], showSettled }
  const lines = [...positionParagraphs(equation), view.why, view.next, view.unlisted, view.stale, view.held?.note].filter((l): l is string => !!l)
  return { headline: view.headline, lines, showSettled }
}
