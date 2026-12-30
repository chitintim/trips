/**
 * "Got some money back?": a refund lowers the original expense by what came back, through the ordinary edit. There is no negative expense: typing the lower
 * amount by hand does exactly the same.
 */
import { toMinorUnits, fromMinorUnits } from '../../../lib/money'
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { formatMoney } from '../lib/formatMoney'
import { canonicalText, readHeld } from './heldMoney'
import { thirdDecimalMessage } from './thirdDecimal'
import type { ExpenseWizardDraft } from './wizardState'

export const ALL_BACK = 'Delete the expense instead. You can undo that.'
export const TOO_MUCH_BACK = 'That is more than the expense was.'
export const MINUS_ON_NEW = 'For money back, open the expense it belongs to and tap "Got some money back?".'

export type MoneyBack = { amount: string; sum: string } | { refusal: string | null }

/** `from`: the saved amount. `text`: what came back, in the expense's own currency. */
export function moneyBack(from: number, text: string, currency: string): MoneyBack {
  const read = parseMoneyInput(text, currency)
  if (!read.ok) return { refusal: read.empty ? null : read.ambiguous ? 'Type it without a thousands separator.' : read.reason }
  const third = thirdDecimalMessage(read.minor, currency)
  if (third) return { refusal: third }
  const was = toMinorUnits(from, currency)
  if (read.minor <= 0) return { refusal: null }
  if (read.minor >= was) return { refusal: read.minor === was ? ALL_BACK : TOO_MUCH_BACK }
  const left = was - read.minor
  const money = (minor: number) => formatMoney(fromMinorUnits(minor, currency), currency)
  return { amount: canonicalText(left, currency), sum: `${money(was)} − ${money(read.minor)} = ${money(left)}` }
}

/**
 * Somebody else changed the amount while money back was on the form: the sum starts from their figure, and the usual question is asked about the result.
 * Where it can't (the new amount is no more than what came back, or in another currency), the person's side is left as it was opened, so theirs is taken.
 */
export function fromNewAmount(mine: ExpenseWizardDraft, opened: ExpenseWizardDraft, stored: { amount: number | string; currency: string }): ExpenseWizardDraft {
  if (!mine.moneyBack || (Number(stored.amount) === Number(opened.amount) && stored.currency === opened.currency)) return mine
  const back = stored.currency === mine.currency ? moneyBack(Number(stored.amount), mine.moneyBack, mine.currency) : null
  if (back && 'amount' in back) return { ...mine, amount: back.amount, money: readHeld(back.amount, mine.currency) }
  return { ...mine, amount: opened.amount, money: opened.money, moneyBack: undefined }
}
