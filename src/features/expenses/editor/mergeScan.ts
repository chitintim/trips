/**
 * A scan read into a form that is already open. The receipt fills only what the person has not touched in this sitting; it never takes over what they chose,
 * and a box they emptied on purpose stays empty.
 *
 * - Always theirs: payer, people, how it is split and each share (the scan has nothing to say about them).
 * - Theirs once they changed it: title, shop, amount, currency, own exchange rate, day, category. A form restored from storage counts as not changed.
 *   A typed amount keeps its currency with it, chosen or not: the number would mean something else in another.
 * - Always the scan's: the receipt (the items read and the notes travel beside the draft).
 *
 * Where the receipt says something else about a field of theirs, `offer` carries its values so the form can offer them ("Use receipt values").
 */
import { moneyToMajor } from '../../../lib/money/parseMoneyInput'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { draftFromParsedReceipt, type ExpenseWizardDraft } from './wizardState'

export type OwnedField = 'title' | 'vendor' | 'amount' | 'currency' | 'rate' | 'date' | 'category'

/** Which of the fields a scan could fill a change made by the person covers. A category guessed from the title is not a choice of theirs. */
export function fieldsChanged(patch: Partial<ExpenseWizardDraft>): OwnedField[] {
  const out: OwnedField[] = []
  if ('description' in patch) out.push('title')
  if ('vendorName' in patch) out.push('vendor')
  if ('amount' in patch) out.push('amount')
  if ('currency' in patch) out.push('currency')
  if ('fxRateOverride' in patch) out.push('rate')
  if ('paymentDate' in patch) out.push('date')
  if ('category' in patch && !('description' in patch)) out.push('category')
  return out
}

export interface ReceiptOffer {
  /** The receipt's values for fields the person holds and that differ from theirs. */
  values: Partial<Pick<ExpenseWizardDraft, 'description' | 'vendorName' | 'amount' | 'currency' | 'paymentDate' | 'category'>>
}

export function mergeScanIntoDraft(input: {
  current: ExpenseWizardDraft
  /** The form as it opens with nothing typed. */
  blank: ExpenseWizardDraft
  parsed: ParsedReceiptData
  receiptPath: string | null
  changed: ReadonlySet<OwnedField>
}): { draft: ExpenseWizardDraft; offer: ReceiptOffer | null } {
  const { current, blank, parsed, receiptPath, changed } = input
  const read = draftFromParsedReceipt(blank, parsed, receiptPath)
  const keepsCurrency = changed.has('currency') || (changed.has('amount') && current.amount.trim() !== '')
  const currency = keepsCurrency ? current.currency : read.currency
  const draft: ExpenseWizardDraft = {
    ...current,
    vendorName: changed.has('vendor') ? current.vendorName : read.vendorName,
    receiptPath: read.receiptPath,
    description: changed.has('title') ? current.description : read.description,
    amount: changed.has('amount') ? current.amount : read.amount,
    currency,
    // A rate belongs to the currency it was typed for.
    fxRateOverride: changed.has('rate') && currency === current.currency ? current.fxRateOverride : blank.fxRateOverride,
    paymentDate: changed.has('date') ? current.paymentDate : read.paymentDate,
    category: changed.has('category') ? current.category : read.category,
  }
  const values: ReceiptOffer['values'] = {}
  if (parsed.total > 0 && differs(draft, String(parsed.total), read.currency)) Object.assign(values, { amount: String(parsed.total), currency: read.currency })
  else if (draft.currency !== read.currency) values.currency = read.currency
  if (read.vendorName && draft.description !== read.description) values.description = read.description
  if (read.vendorName && draft.vendorName !== read.vendorName) values.vendorName = read.vendorName
  if (parsed.receipt_date && draft.paymentDate !== read.paymentDate) values.paymentDate = read.paymentDate
  if (draft.category !== read.category) values.category = read.category
  return { draft, offer: Object.keys(values).length ? { values } : null }
}

/** What of the offer still differs from the form. */
export function stillOffered(draft: ExpenseWizardDraft, offer: ReceiptOffer): ReceiptOffer['values'] {
  const v = offer.values
  const out: ReceiptOffer['values'] = {}
  if (v.amount !== undefined && v.currency !== undefined) {
    if (differs(draft, v.amount, v.currency)) Object.assign(out, { amount: v.amount, currency: v.currency })
  } else if (v.currency !== undefined && draft.currency !== v.currency) out.currency = v.currency
  for (const k of ['description', 'vendorName', 'paymentDate', 'category'] as const) {
    if (v[k] !== undefined && draft[k] !== v[k]) out[k] = v[k]
  }
  return out
}

/** Is the amount on the form another amount from the receipt's? */
export function differs(draft: Pick<ExpenseWizardDraft, 'amount' | 'currency'>, amount: string, currency: string): boolean {
  return draft.currency !== currency || moneyToMajor(draft.amount, currency) !== Number(amount)
}
