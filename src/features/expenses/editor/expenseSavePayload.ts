/**
 * Pure builders for what the expense editor saves (expenses, expense_splits).
 * Extracted verbatim from the wizard's old handleSubmit so the one-screen form
 * and the old four-step wizard write byte-identical rows. Characterised in
 * expenseSavePayload.test.ts.
 */
import { computeSplits } from './computeSplits'
import { itemizedCurrencyProblem, type ItemizedFigures } from './readCurrency'
import { splitBaseCurrencyAmount, type ExpenseFxFields } from '../../../lib/fx/resolveExpenseFxFields'
import type { SplitRow, ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ExpenseWizardDraft } from './wizardState'
import type { ItemizedSaveLine } from '../itemized/itemizedState'

export const NOBODY_CHOSEN_MESSAGE = 'Choose who was at this meal.'

/**
 * The people to store on an itemised expense: only those the screen can show (`rosterIds`, when given: the people on the trip, plus anyone already on
 * the expense who has since left it). The database reads an empty list there as EVERYONE on the trip, so one is refused rather than sent.
 */
function peopleOnItemised(ids: string[], rosterIds?: readonly string[]): string[] {
  const kept = rosterIds ? ids.filter((id) => rosterIds.includes(id)) : ids
  if (kept.length === 0) throw new Error(NOBODY_CHOSEN_MESSAGE)
  return kept
}

export function buildSplitRows(draft: ExpenseWizardDraft, amountMajor: number, fx: ExpenseFxFields, baseCurrency?: string): SplitRow[] {
  const splits = computeSplits({
    mode: draft.splitMode,
    amountMajor,
    currency: draft.currency,
    participantIds: draft.participantIds,
    entries: draft.splitEntries,
  })
  return splits.map((s) => ({
    user_id: s.userId,
    amount: s.amountMajor,
    split_type:
      draft.splitMode === 'shares' ? 'shares' : draft.splitMode === 'percentage' ? 'percentage' : draft.splitMode === 'custom' ? 'custom' : 'equal',
    percentage: s.percentage,
    shares: s.shares,
    base_currency_amount: splitBaseCurrencyAmount(s.amountMajor, fx, baseCurrency),
  }))
}

/**
 * The expense row the editor saves. `fx` = the exchange-rate fields to write, or null to send NONE (an edit that did not change the currency, amount, date
 * or manual rate: the stored rate must stay exactly as it is).
 */
export function buildExpensePayload(
  draft: ExpenseWizardDraft,
  amountMajor: number,
  receiptUrl: string | null,
  fx: ExpenseFxFields | null,
  opts: { includeParticipantIds?: boolean } = {}
) {
  // An edit that did not change who was there must not write the list: the
  // stored NULL means "the default people" and is worth keeping.
  const participants = opts.includeParticipantIds === false ? {} : { participant_ids: draft.participantIds }
  return {
    description: draft.description.trim(),
    amount: amountMajor,
    currency: draft.currency,
    category: draft.category as ExpenseWithDetails['category'],
    vendor_name: draft.vendorName.trim() || null,
    payment_date: draft.paymentDate,
    paid_by: draft.paidBy,
    ...participants,
    receipt_url: receiptUrl,
    ...(fx ? { fx_rate: fx.fx_rate, fx_rate_date: fx.fx_rate_date, base_currency_amount: fx.base_currency_amount, rate_source: fx.rate_source } : {}),
  }
}

/**
 * Details-only edit (a trip whose balances are frozen): the wording, category, shop and receipt, nothing that moves money. Sent as-is to save_expense,
 * which refuses anything else while the trip is frozen.
 */
export function buildDetailsOnlyPayload(draft: Pick<ExpenseWizardDraft, 'description' | 'category' | 'vendorName'>, receiptUrl: string | null) {
  return {
    description: draft.description.trim(),
    category: draft.category as ExpenseWithDetails['category'],
    vendor_name: draft.vendorName.trim() || null,
    receipt_url: receiptUrl,
  }
}

/**
 * Header-only edit of an itemised expense (title, category, date, payer,
 * receipt, who was there). The total belongs to the items, so no amount,
 * currency or FX figure is sent: they cannot drift from the line totals.
 */
export function buildItemizedHeaderEditPayload(draft: ExpenseWizardDraft, receiptUrl: string | null, opts: { includeParticipantIds?: boolean; rosterIds?: readonly string[] } = {}) {
  const participants = opts.includeParticipantIds ? { participant_ids: peopleOnItemised(draft.participantIds, opts.rosterIds) } : {}
  return {
    description: draft.description.trim(),
    category: draft.category as ExpenseWithDetails['category'],
    vendor_name: draft.vendorName.trim() || null,
    payment_date: draft.paymentDate,
    paid_by: draft.paidBy,
    ...participants,
    receipt_url: receiptUrl,
  }
}

/** The new receipt's lines as `create_itemised_expense` takes them: numbered in the order they are on the screen. */
export function buildItemizedLineRows(lines: ReadonlyArray<ItemizedSaveLine>) {
  return lines.map((li, i) => ({
    line_number: i + 1,
    name_original: li.name_original,
    name_english: li.name_english,
    quantity: li.quantity,
    unit_price: li.unit_price,
    subtotal: li.subtotal,
    tax_amount: li.tax_amount,
    service_amount: li.service_amount,
    line_discount_amount: li.line_discount_amount,
    total_amount: li.total_amount,
  }))
}

/**
 * Header row saved for an itemised expense (line items + claims carry the split). Refuses (throws) when the items are not in the expense's currency or do
 * not add up to the total, so inconsistent rows are never written.
 */
export function buildItemizedExpensePayload(draft: ExpenseWizardDraft, items: ItemizedFigures, fx: ExpenseFxFields | null, participantIds: string[] | null = draft.participantIds, receiptUrl: string | null = draft.receiptPath, rosterIds?: readonly string[]) {
  const problem = itemizedCurrencyProblem(draft, items)
  if (problem) throw new Error(problem)
  return {
    description: draft.description.trim() || draft.vendorName || 'Itemised receipt',
    amount: items.totalMajor,
    currency: draft.currency,
    category: draft.category as ExpenseWithDetails['category'],
    vendor_name: draft.vendorName.trim() || null,
    payment_date: draft.paymentDate,
    paid_by: draft.paidBy,
    // null = leave the stored "default people" as it is
    participant_ids: participantIds === null ? null : peopleOnItemised(participantIds, rosterIds),
    receipt_url: receiptUrl,
    ai_parsed: true,
    status: 'unallocated' as const,
    // null = send no rate fields (an edit whose currency, total, date and manual rate did not change keeps the stored rate)
    ...(fx ? { fx_rate: fx.fx_rate, fx_rate_date: fx.fx_rate_date, base_currency_amount: fx.base_currency_amount, rate_source: fx.rate_source } : {}),
  }
}
