/**
 * A scan read into a form that is already open. The receipt fills what the person has not touched; it never takes over what they chose.
 *
 * - Always theirs: payer, people, how it is split and each share (the scan has nothing to say about them).
 * - Theirs if they changed it in this sitting: title, amount with its currency, own exchange rate, day, category. A form restored from storage counts as
 *   not changed. A box they emptied holds nothing to keep.
 * - Always the scan's: the receipt and the shop name (the items read and the notes travel beside the draft).
 *
 * When they typed an amount and the receipt says another, theirs stays and `receiptSays` carries the other so the form can say so.
 */
import { moneyToMajor } from '../../../lib/money/parseMoneyInput'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { draftFromParsedReceipt, type ExpenseWizardDraft } from './wizardState'

export type OwnedField = 'title' | 'amount' | 'rate' | 'date' | 'category'

/** Which of the fields a scan could fill a change made by the person covers. A category guessed from the title is not a choice of theirs. */
export function fieldsChanged(patch: Partial<ExpenseWizardDraft>): OwnedField[] {
  const out: OwnedField[] = []
  if ('description' in patch) out.push('title')
  if ('amount' in patch || 'currency' in patch) out.push('amount')
  if ('fxRateOverride' in patch) out.push('rate')
  if ('paymentDate' in patch) out.push('date')
  if ('category' in patch && !('description' in patch)) out.push('category')
  return out
}

export interface ReceiptSays {
  /** The receipt's total, as it would be written in the amount box. */
  amount: string
  currency: string
  /** The currency the form had when the scan arrived (theirs). */
  keptCurrency: string
}

export function mergeScanIntoDraft(input: {
  current: ExpenseWizardDraft
  /** The form as it opens with nothing typed. */
  blank: ExpenseWizardDraft
  parsed: ParsedReceiptData
  receiptPath: string | null
  changed: ReadonlySet<OwnedField>
}): { draft: ExpenseWizardDraft; receiptSays: ReceiptSays | null } {
  const { current, blank, parsed, receiptPath, changed } = input
  const read = draftFromParsedReceipt(blank, parsed, receiptPath)
  const ownsTitle = changed.has('title') && current.description.trim() !== ''
  const ownsAmount = changed.has('amount') && current.amount.trim() !== ''
  const currency = ownsAmount ? current.currency : read.currency
  const draft: ExpenseWizardDraft = {
    ...current,
    vendorName: read.vendorName,
    receiptPath: read.receiptPath,
    description: ownsTitle ? current.description : read.description,
    amount: ownsAmount ? current.amount : read.amount,
    currency,
    // A rate belongs to the currency it was typed for.
    fxRateOverride: changed.has('rate') && currency === current.currency ? current.fxRateOverride : blank.fxRateOverride,
    paymentDate: changed.has('date') && current.paymentDate ? current.paymentDate : read.paymentDate,
    category: changed.has('category') ? current.category : read.category,
  }
  return { draft, receiptSays: ownsAmount && parsed.total > 0 && differs(draft, String(parsed.total), read.currency) ? { amount: String(parsed.total), currency: read.currency, keptCurrency: currency } : null }
}

/** Is the amount on the form another amount from the receipt's? */
export function differs(draft: Pick<ExpenseWizardDraft, 'amount' | 'currency'>, amount: string, currency: string): boolean {
  return draft.currency !== currency || moneyToMajor(draft.amount, currency) !== Number(amount)
}
