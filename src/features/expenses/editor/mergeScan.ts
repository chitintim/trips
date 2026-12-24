/**
 * A scan read into a form that is already open. The receipt fills only what the person has not touched in this sitting; it never takes over what they chose,
 * and a box they emptied on purpose stays empty.
 *
 * - Always theirs: payer, people, how it is split and each share (the scan has nothing to say about them).
 * - Theirs once they changed it: title, shop, amount, currency, own exchange rate, day, category. A form restored from storage counts as not changed.
 *   A typed amount keeps its currency with it, chosen or not: the number would mean something else in another.
 * - Always the scan's: the receipt (the items read and the notes travel beside the draft).
 * - Only what the receipt gave is taken: a missing total, shop, day, currency or category leaves what is there. Without a total, an amount already there
 *   keeps its currency too.
 *
 * Where the receipt says something else about a field of theirs, `offer` carries its values so the form can offer them ("Use receipt values").
 */
import { toMinorUnits } from '../../../lib/money'
import { minorIn } from './heldMoney'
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
  const vendor = parsed.vendor_name?.trim() ?? ''
  const total = parsed.total > 0 ? String(parsed.total) : null
  const category = read.category === parsed.expense_category ? read.category : null
  const hasAmount = current.amount.trim() !== ''
  const keepsCurrency = !parsed.currency || changed.has('currency') || (hasAmount && (changed.has('amount') || total === null))
  const currency = keepsCurrency ? current.currency : parsed.currency
  const draft: ExpenseWizardDraft = {
    ...current,
    vendorName: changed.has('vendor') || !vendor ? current.vendorName : vendor,
    receiptPath: receiptPath ?? current.receiptPath,
    description: changed.has('title') ? current.description : vendor || current.description || 'Receipt',
    amount: changed.has('amount') || total === null ? current.amount : total,
    currency,
    // A rate belongs to the currency it was typed for.
    fxRateOverride: currency === current.currency ? current.fxRateOverride : blank.fxRateOverride,
    paymentDate: changed.has('date') || !parsed.receipt_date ? current.paymentDate : parsed.receipt_date,
    category: changed.has('category') || !category ? current.category : category,
    // A day read off the receipt is that receipt's: it does not move with the clock.
    ...(!changed.has('date') && parsed.receipt_date && { followsToday: undefined }),
  }
  const values: ReceiptOffer['values'] = {}
  if (total !== null && differs(draft, total, parsed.currency || draft.currency)) Object.assign(values, { amount: total, currency: parsed.currency || draft.currency })
  else if (parsed.currency && draft.currency !== parsed.currency) values.currency = parsed.currency
  if (vendor && draft.description !== vendor) values.description = vendor
  if (vendor && draft.vendorName !== vendor) values.vendorName = vendor
  if (parsed.receipt_date && draft.paymentDate !== parsed.receipt_date) values.paymentDate = parsed.receipt_date
  if (category && draft.category !== category) values.category = category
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
export function differs(draft: Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'money'>, amount: string, currency: string): boolean {
  return draft.currency !== currency || minorIn(draft.amount, draft.money, currency) !== toMinorUnits(Number(amount), currency)
}
