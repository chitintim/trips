/**
 * Figures that were read off a receipt, or typed as items, are in one currency. If the form then says another, the person may be correcting a misread
 * symbol or may expect a conversion (there is none), so nothing is saved until they have said which.
 */
import { formatMoney } from '../lib/formatMoney'
import { toMinorUnits, fromMinorUnits, sumMinorUnits } from '../../../lib/money'
import type { ItemizedSaveLine } from '../itemized/itemizedState'
import type { ExpenseWizardDraft } from './wizardState'

/** The currency in everyday words: "pounds", "yen", "euros". An unknown code stays as it is. */
export function currencyWords(code: string): string {
  if (code === 'GBP') return 'pounds'
  if (code === 'JPY') return 'yen'
  try {
    const parts = new Intl.NumberFormat('en-GB', { style: 'currency', currency: code, currencyDisplay: 'name' }).formatToParts(2)
    return parts.find((p) => p.type === 'currency')?.value ?? code
  } catch {
    return code
  }
}

/** What the button says while the question stands. */
export const CURRENCY_FIRST = 'Choose the currency first.'
/** The id of the question's first answer, where a tap on a button that waits for it lands. */
export const CURRENCY_ANSWER_ID = 'expense-currency-answer'

/** The unanswered question, or null: the person is to say whether the figures' currency or the chosen one is right. */
export function pendingFigures(draft: Pick<ExpenseWizardDraft, 'figures' | 'currency'>): ExpenseWizardDraft['figures'] | null {
  return draft.figures?.ask && draft.figures.currency !== draft.currency ? draft.figures : null
}

export function currencyQuestionText(figures: NonNullable<ExpenseWizardDraft['figures']>, chosen: string) {
  const was = figures.scanned ? 'The receipt was read as' : 'The items were entered as'
  const is = figures.scanned ? 'The receipt is in' : 'The items are in'
  return {
    question: `${was} ${formatMoney(figures.total, figures.currency)}. You chose ${currencyWords(chosen)}.`,
    keepNumbers: `${is} ${currencyWords(chosen)}: keep the numbers`,
    keepCurrency: `Keep it in ${currencyWords(figures.currency)}`,
  }
}

/** What an itemised save hands over: the currency the items were shown in, their total and the lines. */
export interface ItemizedFigures {
  currency: string
  totalMajor: number
  lineItems: ItemizedSaveLine[]
}

/** Why these items must not be saved under this form, or null. */
export function itemizedCurrencyProblem(draft: Pick<ExpenseWizardDraft, 'figures' | 'currency'>, items: ItemizedFigures): string | null {
  if (pendingFigures(draft)) return 'Choose which currency the figures are in before you save.'
  const c = draft.currency
  if (items.currency !== c) return `The items are in ${currencyWords(items.currency)} but the expense is in ${currencyWords(c)}. Go back and choose which is right.`
  const fits = (v: number) => Math.abs(fromMinorUnits(toMinorUnits(v, c), c) - v) < 1e-9
  const amounts = items.lineItems.flatMap((l) => [l.unit_price, l.subtotal, l.tax_amount, l.service_amount, l.line_discount_amount ?? 0, l.total_amount])
  if (![items.totalMajor, ...amounts].every(fits)) return `An amount on this receipt has more decimal places than ${currencyWords(c)} can have. Check the items.`
  if (sumMinorUnits(items.lineItems.map((l) => toMinorUnits(l.total_amount, c))) !== toMinorUnits(items.totalMajor, c)) {
    return "The items don't add up to the total. Check the items and try again."
  }
  return null
}
