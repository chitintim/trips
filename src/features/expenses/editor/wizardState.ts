/**
 * Shared state shape for the expense editor wizard (plan §10 #2). Each step
 * (details/payer/split/review) is its own component file; this module is
 * the single source of truth for the in-progress draft so steps never
 * derive from query data mid-edit (Form & Flow Standard point 5) and so
 * useFormDraft can persist/restore the whole draft as one JSON blob.
 */
import type { SplitMode } from '../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ParsedReceiptData } from '../../../lib/receiptParsing'
import { newExpenseClientId } from './clientId'
import { heldNumber, type Held } from './heldMoney'
import type { ItemizedDraft } from '../itemized/itemizedState'
import type { ReceiptParseResult } from '../../../shared/contracts/receiptParseResult'

export interface SplitEntry {
  userId: string
  /** Custom mode: raw entered amount (major units, string for input binding). Percentage mode: percent string. Shares mode: share weight (default 1, couples 2x). */
  value: string
  /** Custom mode: the amount as read when it was typed. */
  money?: Held
}

/** Scanned or typed item figures: their currency and total (major units). */
export interface Figures {
  currency: string
  total: number
  scanned: boolean
  /** The person has to say which currency is meant (while the form's differs). */
  ask?: boolean
  /** The amount the form held when it left the figures' currency. */
  kept?: Held
  /** "Use what I typed": the figures are left out, untouched, until Undo or until they are wanted again. */
  aside?: boolean
  /** The person answered "keep the numbers": the figures are now in a currency they were not read in, and are not said to have been. */
  relabelled?: boolean
  /** The receipt these were read off (its path): scanned figures are only ever held with their own photo. */
  receipt?: string | null
}

/** A receipt and what came with it, taken off the form by the person, so that Undo can put it back. */
export interface RemovedReceipt {
  receiptPath: string | null
  scan: { parsed: ParsedReceiptData | null; receipt: ReceiptParseResult | null } | null
  items?: ItemizedDraft
  figures?: Figures
  /** The amount box held the receipt's own number under another currency, unanswered, and was emptied with it. */
  cleared?: boolean
  /** The amount box as it was with this receipt. Undo puts it back, unless an amount has been typed since. */
  box?: Held
  typedSince?: boolean
  /** What was taken off before this and is still waiting for its own Undo. */
  earlier?: RemovedReceipt
  /** Taken by an Undo, with the items as they stood: restoring it restores exactly those (or none). */
  whole?: boolean
}

export interface ExpenseWizardDraft {
  /**
   * The id this expense is saved under. Made when the form opens and kept in the draft, so a retry, a double tap or closing and reopening the form
   * reuses it and can only ever save ONE expense. An edit uses the expense's own id.
   */
  clientId: string
  // --- details step ---
  description: string
  vendorName: string
  amount: string
  currency: string
  paymentDate: string // YYYY-MM-DD
  /** Nobody chose the date: it is the trip's today, and moves when the day turns over. Unset on a date that was picked, read off a receipt or kept. */
  followsToday?: boolean
  category: string
  /** expenses.participant_ids -- "who was there?", defaults to all participants. */
  participantIds: string[]
  receiptPath: string | null
  /** `amount` as read when it was typed or scanned (see heldMoney.ts). */
  money?: Held
  /** The currency the scanned or typed item figures are in (see readCurrency.ts). */
  figures?: Figures
  /** The one copy of the items: read off the receipt, saved, or typed. Kept when the split is something else. */
  items?: ItemizedDraft
  removed?: RemovedReceipt
  /** "Who was at this meal?" where it was changed on the items screen (unset: the people the expense is for). */
  atMeal?: string[]
  /** Who has been asked about ("Were they part of it?") and answered: not asked again. */
  leftOutAsked?: string[]
  /** What came back, as typed, while the amount on the form is the saved one less that. */
  moneyBack?: string

  // --- payer step ---
  paidBy: string

  // --- split step ---
  splitMode: SplitMode
  splitEntries: SplitEntry[]
  /** Accommodation-only: whether nights-weighting was applied (informational, re-derivable). */
  nightsWeightingApplied: boolean

  // --- review step ---
  fxRateOverride: string | null // manual rate override, writes rate_source='manual'
}

export function emptyWizardDraft(defaults: {
  today: string
  baseCurrency: string
  currentUserId: string
  allParticipantIds: string[]
}): ExpenseWizardDraft {
  return {
    clientId: newExpenseClientId(),
    description: '',
    vendorName: '',
    amount: '',
    currency: defaults.baseCurrency,
    paymentDate: defaults.today,
    followsToday: true,
    category: 'other',
    participantIds: [...defaults.allParticipantIds],
    receiptPath: null,
    paidBy: defaults.currentUserId,
    splitMode: 'equal',
    splitEntries: defaults.allParticipantIds.map((userId) => ({ userId, value: '' })),
    nightsWeightingApplied: false,
    fxRateOverride: null,
  }
}

/** Only a form with something typed or attached is worth keeping: an untouched one is never stored, so it can never be "restored" over anything. */
export function hasDraftContent(draft: ExpenseWizardDraft): boolean {
  const typedItems = draft.items?.lineItems.some((l) => l.nameOriginal.trim() || l.lineTotal.trim() || l.unitPrice.trim())
  return !!(draft.amount.trim() || draft.description.trim() || draft.vendorName.trim() || draft.receiptPath || typedItems || draft.removed)
}

/** A new expense's payer is the signed-in user; if they were not known when the draft was made, fill it in later but never over a choice. */
export function withDefaultPayer(draft: ExpenseWizardDraft, userId: string | undefined): ExpenseWizardDraft {
  return draft.paidBy || !userId ? draft : { ...draft, paidBy: userId }
}


/**
 * Who a saved expense is for, as the editor starts out. A stored list wins. A
 * NULL list (every itemised receipt, and older expenses) means "the default
 * people", so it is seeded from the in-scope default rather than from every
 * active participant (which would include declined people), or, for an old
 * plain split, from the people it was actually split between.
 */
export function seedParticipantIds(
  expense: Pick<ExpenseWithDetails, 'participant_ids' | 'splits' | 'line_items'>,
  defaultTaggedIds: string[]
): string[] {
  // An empty stored list means the same as none to the database (everyone), so the default people are shown rather than nobody.
  if (expense.participant_ids?.length) return expense.participant_ids
  if (expense.line_items.length === 0 && expense.splits.length > 0) return expense.splits.map((s) => s.user_id)
  return defaultTaggedIds
}

/** True when the selection differs from what the editor was seeded with (order does not matter). */
export function participantSelectionChanged(selected: string[], seeded: string[]): boolean {
  if (selected.length !== seeded.length) return true
  const set = new Set(seeded)
  return selected.some((id) => !set.has(id))
}

/** Seeds the draft from a saved expense (edit mode). Pure so the round trip is testable. `defaultTaggedIds` = defaultTaggedParticipantIds(participants, isConfirmationEnabled(trip)). */
export function draftFromExpense(expense: ExpenseWithDetails, defaultTaggedIds: string[]): ExpenseWizardDraft {
  return {
    clientId: expense.id,
    description: expense.description,
    vendorName: expense.vendor_name ?? '',
    amount: String(expense.amount),
    currency: expense.currency,
    paymentDate: expense.payment_date,
    category: expense.category,
    participantIds: seedParticipantIds(expense, defaultTaggedIds),
    receiptPath: expense.receipt_url,
    paidBy: expense.paid_by,
    // Itemized expenses have no expense_splits rows; line_items presence is the signal.
    splitMode: expense.line_items.length > 0 ? 'itemized' : expense.splits[0]?.split_type ?? 'equal',
    splitEntries: expense.splits.map((s) => ({
      userId: s.user_id,
      value:
        s.split_type === 'percentage'
          ? String(s.percentage ?? '')
          : s.split_type === 'shares'
            ? String(s.shares ?? '1')
            : s.split_type === 'custom'
              ? String(s.amount)
              : '',
    })),
    nightsWeightingApplied: false,
    fxRateOverride: expense.rate_source === 'manual' && expense.fx_rate ? String(expense.fx_rate) : null,
  }
}

const VALID_CATEGORIES = ['accommodation', 'transport', 'food', 'activities', 'equipment', 'other']

/** Everything the scan read, laid over a blank draft. Nothing parsed is dropped here: the full parse also travels to the itemised editor. */
export function draftFromParsedReceipt(blank: ExpenseWizardDraft, parsed: ParsedReceiptData, receiptPath: string | null): ExpenseWizardDraft {
  const vendor = parsed.vendor_name?.trim() ?? ''
  const readIn = parsed.v2?.receipt.currency || parsed.currency
  const readTotal = parsed.total > 0 ? parsed.total : (parsed.v2?.receipt.line_items ?? []).reduce((sum, l) => sum + l.line_total, 0)
  return {
    ...blank,
    figures: readIn && readTotal > 0 ? { currency: readIn, total: readTotal, scanned: true, receipt: receiptPath ?? blank.receiptPath } : undefined,
    description: vendor || blank.description || 'Receipt',
    vendorName: vendor,
    amount: parsed.total > 0 ? heldNumber(parsed.total, parsed.currency || blank.currency).text : blank.amount,
    money: parsed.total > 0 ? heldNumber(parsed.total, parsed.currency || blank.currency) : blank.money,
    currency: parsed.currency || blank.currency,
    paymentDate: parsed.receipt_date || blank.paymentDate,
    followsToday: parsed.receipt_date ? undefined : blank.followsToday,
    category: VALID_CATEGORIES.includes(parsed.expense_category) ? parsed.expense_category : 'food',
    receiptPath: receiptPath ?? blank.receiptPath,
  }
}

/** Number of lines the scan read (v2 receipt preferred, legacy list as fallback). */
export interface ScanNotes {
  /** Why the items and the total disagree. */
  reconciliation: string | null
  /** What to check because the scan was unsure of it. */
  check: string | null
}

/** Below this the scan is shown as hard to read. Same threshold the server uses for a single line. */
const LOW_CONFIDENCE = 0.7

/** The warnings to show under a scanned receipt, in plain words. */
export function scanNotes(parsed: ParsedReceiptData | null | undefined): ScanNotes {
  if (!parsed) return { reconciliation: null, check: null }
  const reconciled = parsed.v2?.reconciliation.reconciled ?? parsed.total_matches
  const reconciliation =
    parsed.reconciliation_note ??
    (reconciled === false ? 'The items we read do not add up to the receipt total. Please check them against the photo before you save.' : null)
  let check: string | null = null
  const lines = parsed.review_lines ?? []
  if (parsed.overall_confidence != null && parsed.overall_confidence < LOW_CONFIDENCE) {
    check = 'This receipt was hard to read. Please check the total and the items against the photo.'
  } else if (lines.length === 1) {
    check = `Please check item ${lines[0]} against the photo.`
  } else if (lines.length > 5) {
    check = `Please check ${lines.length} of the items against the photo.`
  } else if (lines.length > 1) {
    check = `Please check items ${lines.slice(0, -1).join(', ')} and ${lines[lines.length - 1]} against the photo.`
  }
  return { reconciliation, check }
}

export function parsedLineCount(parsed: ParsedReceiptData | null | undefined): number {
  if (!parsed) return 0
  return parsed.v2?.receipt.line_items.length ?? parsed.line_items?.length ?? 0
}
