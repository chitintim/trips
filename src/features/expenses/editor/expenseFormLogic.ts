/**
 * Pure logic for the one-screen add/edit expense form: category guess,
 * validation, summary lines and the outcome-stating primary button label.
 */
import { formatDay } from '../../../lib/time/format'
import { toMinorUnits, fromMinorUnits, largestRemainderDistribute, formatMoney as formatHeadline } from '../../../lib/money'
import { formatMoney } from '../lib/formatMoney'
import { parseMoneyInput, decimalOr } from '../../../lib/money/parseMoneyInput'
import { minorIn, heldOf, askedOf, isAmbiguous } from './heldMoney'
import { getCurrencyExponent } from '../../../lib/money'
import { validateSplitSum, hasUnreadableEntry } from './computeSplits'
import type { ExpenseWizardDraft } from './wizardState'
import { headerTextProblems, itemsAsk } from '../itemized/itemizedState'

const CATEGORY_WORDS: Array<[string, RegExp]> = [
  ['accommodation', /\b(hotel|hostel|airbnb|apartment|chalet|lodge|b&b|campsite|accommodation|rent)\b/i],
  ['transport', /\b(taxi|uber|bolt|train|bus|metro|tube|flight|ferry|fuel|petrol|diesel|parking|toll|car hire|rental car|transfer)\b/i],
  ['activities', /\b(ticket|tickets|lift pass|ski pass|museum|tour|excursion|lesson|entry|admission|spa|cinema)\b/i],
  ['equipment', /\b(ski hire|gear|equipment|boots|helmet|kit)\b/i],
  ['food', /\b(dinner|lunch|breakfast|brunch|coffee|cafe|café|bar|pub|drinks?|beer|wine|pizza|ramen|sushi|restaurant|groceries|supermarket|snacks?|bakery|tapas|burger|takeaway)\b/i],
]

/** Guesses a category from the title; mealtime default for unmatched titles is left to the caller (returns null). */
export function guessCategory(title: string): string | null {
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(title)) return cat
  return null
}

/**
 * The category after the title changes. A guess from the title wins over the
 * mealtime default and an earlier guess, but never over a category the person
 * picked themselves. No guess leaves the category as it is.
 */
export function categoryAfterTitle(title: string, current: string, userPicked: boolean): string {
  if (userPicked) return current
  return guessCategory(title) ?? current
}

export interface FormErrors {
  title?: string
  vendor?: string
  amount?: string
  people?: string
  split?: string
}

/** The amount typed in the form, in major units; 0 when blank or not readable (see parseMoneyInput for the reason). */
export function draftAmountMajor(draft: Pick<ExpenseWizardDraft, 'amount' | 'currency' | 'money'>): number {
  return fromMinorUnits(minorIn(draft.amount, draft.money, draft.currency) ?? 0, draft.currency)
}

/** What the database will not hold: two decimals at most, and under 100,000,000 (see save_expense). */
function unsavableAmount(amountMajor: number, currency: string): string | null {
  if (amountMajor >= 100_000_000) return 'Enter an amount under 100,000,000.'
  if (getCurrencyExponent(currency) > 2 && Math.abs(amountMajor * 100 - Math.round(amountMajor * 100)) > 1e-6) return `${currency} amounts can be saved with at most 2 decimal places.`
  return null
}

/** How far a custom or percent split is from the total: "¥400 still to share out", "¥400 too much". */
export function splitGap(mode: 'custom' | 'percentage', v: { sumMajor: number; targetMajor: number }, currency: string): string {
  const scale = mode === 'percentage' ? 100 : toMinorUnits(1, currency)
  const gap = Math.round(v.targetMajor * scale) - Math.round(v.sumMajor * scale)
  const size = mode === 'percentage' ? `${Math.abs(gap) / 100}%` : formatMoney(fromMinorUnits(Math.abs(gap), currency), currency)
  return gap >= 0 ? `${size} still to share out` : `${size} too much`
}

export function validateForm(draft: ExpenseWizardDraft, touched: { title: boolean; amount: boolean }): { errors: FormErrors; canSubmit: boolean } {
  const held = heldOf(draft.amount, draft.money, draft.currency)
  const amountMajor = draftAmountMajor(draft)
  // The text is read here only for the words that say why a box could not be read.
  const why = held.minor === null ? parseMoneyInput(draft.amount, draft.currency) : null
  const stillAsked = askedOf(draft.amount, draft.money, draft.currency) || (why && !why.ok && why.ambiguous) || (held.minor === null && isAmbiguous(held)) ? 'Choose which amount you meant.' : null
  const amountProblem = stillAsked ?? (why && !why.ok && !why.empty ? why.reason : null) ?? unsavableAmount(amountMajor, draft.currency)
  const errors: FormErrors = {}
  const hard: boolean[] = []
  const titleBad = draft.description.trim().length === 0
  const amountBad = amountMajor <= 0
  hard.push(titleBad, amountBad)
  const text = headerTextProblems(draft.description, draft.vendorName ?? '')
  if (text.description) {
    errors.title = text.description
    hard.push(true)
  }
  if (text.vendor) {
    errors.vendor = text.vendor
    hard.push(true)
  }
  if (titleBad && touched.title) errors.title = 'Say what it was for'
  if (amountBad && touched.amount) errors.amount = 'Enter an amount greater than 0'
  if (amountProblem) {
    errors.amount = amountProblem
    hard.push(true)
  }
  // Nothing saves while any box is waiting to be told which amount it means.
  if (draft.items && itemsAsk(draft.items)) {
    errors.split = 'An item price can be read two ways. Open Itemised and choose.'
    hard.push(true)
  }
  if (draft.participantIds.length === 0) {
    errors.people = 'Pick at least one person to split it with'
    hard.push(true)
  }
  if ((draft.splitMode === 'custom' || draft.splitMode === 'percentage' || draft.splitMode === 'shares') && hasUnreadableEntry(draft.splitMode, draft.splitEntries, draft.participantIds, draft.currency)) {
    errors.split = draft.splitMode === 'custom' ? "One of the amounts in the split can't be read. Use digits and one decimal point." : "One of the numbers in the split can't be read. Use digits and one decimal point."
    hard.push(true)
  } else if (draft.splitMode === 'custom' && draft.splitEntries.some((e) => draft.participantIds.includes(e.userId) && !!unsavableAmount(fromMinorUnits(minorIn(e.value, e.money, draft.currency) ?? 0, draft.currency), draft.currency))) {
    errors.split = `${draft.currency} amounts can be saved with at most 2 decimal places.`
    hard.push(true)
  } else if ((draft.splitMode === 'custom' || draft.splitMode === 'percentage') && amountMajor > 0) {
    const v = validateSplitSum(draft.splitMode, draft.splitEntries, draft.participantIds, amountMajor, draft.currency)
    if (!v.isValid) {
      errors.split = splitGap(draft.splitMode, v, draft.currency)
      hard.push(true)
    }
  }
  if (draft.splitMode === 'shares' && draft.participantIds.length > 0) {
    // A blank or zero share counts for nothing; with no positive share there is nothing to split by.
    const anyShare = draft.participantIds.some((id) => decimalOr(draft.splitEntries.find((e) => e.userId === id)?.value ?? '', 0, { maxDecimals: 2 }) > 0)
    if (!anyShare) {
      errors.split = 'Give at least one person a share.'
      hard.push(true)
    }
  }
  return { errors, canSubmit: !hard.some(Boolean) && !!draft.paidBy }
}

/** "Add £60 · £10 each" for equal splits ("£6.66 or £6.67 each" where the shares differ), "Add £60" otherwise; edits say "Save changes". */
export function primaryButtonLabel(draft: ExpenseWizardDraft, isEdit: boolean): string {
  const amountMajor = draftAmountMajor(draft)
  if (isEdit) return amountMajor > 0 ? `Save changes · ${formatHeadline(amountMajor, draft.currency)}` : 'Save changes'
  if (amountMajor <= 0) return 'Add expense'
  const total = formatHeadline(amountMajor, draft.currency)
  if (draft.splitMode === 'equal' && draft.participantIds.length > 1) {
    const minor = toMinorUnits(amountMajor, draft.currency)
    const parts = largestRemainderDistribute(minor, draft.participantIds.map(() => 1))
    const share = (part: number) => formatHeadline(fromMinorUnits(part, draft.currency), draft.currency)
    const [low, high] = [Math.min(...parts), Math.max(...parts)]
    return `Add ${total} · ${low === high ? share(high) : `${share(low)} or ${share(high)}`} each`
  }
  return `Add ${total}`
}

export function splitSummary(draft: ExpenseWizardDraft): string {
  const n = draft.participantIds.length
  const people = `${n} ${n === 1 ? 'person' : 'people'}`
  switch (draft.splitMode) {
    case 'equal':
      return `Split equally between ${people}`
    case 'custom':
      return `Split by custom amounts between ${people}`
    case 'percentage':
      return `Split by percent between ${people}`
    case 'shares':
      return `Split by shares between ${people}`
    default:
      return `Itemised between ${people}`
  }
}

export function dateSummary(paymentDate: string, today: string): string {
  if (paymentDate === today) return 'Today'
  return formatDay(paymentDate) || paymentDate
}

/** Which of the summary lines are open: only tapped ones. At most one at a time. */
export type OpenLine = 'payer' | 'split' | 'date' | 'category' | null
export function toggleLine(current: OpenLine, line: Exclude<OpenLine, null>): OpenLine {
  return current === line ? null : line
}

/** Scan prefill: the Itemise / Just split the total choice. */
export function itemiseChoice(lineCount: number): { show: boolean; label: string } {
  return { show: lineCount >= 1, label: `Itemise · ${lineCount} ${lineCount === 1 ? 'item' : 'items'} read` }
}

/** What the frozen trip shows instead of a form: never let anyone fill it and fail at save. */
export function isFrozen(trip: { settlement_snapshot?: unknown }): boolean {
  return !!trip.settlement_snapshot
}

/** Which screen the editor shows. A frozen trip wins over everything, including a stale itemised editor left open; then a closed receipt. */
export function pickEditorScreen(frozen: boolean, showItemized: boolean, claimsClosed = false): 'frozen' | 'closed' | 'itemized' | 'form' {
  if (frozen) return 'frozen'
  // A receipt whose claims are closed is final for amount, currency, payer, people and items until the payer reopens it (the database refuses
  // those writes), so the editor shows a notice instead of a form that would fail on save.
  if (claimsClosed) return 'closed'
  return showItemized ? 'itemized' : 'form'
}

/** A form opened from a scan already holds something worth keeping (and a scan that costs a daily allowance), so closing it asks first. */
export function startsDirty(scan: { parsedData?: unknown; parsedReceipt?: unknown; receiptPath?: string | null }): boolean {
  return !!(scan.parsedData || scan.parsedReceipt || scan.receiptPath)
}

/**
 * Who is offered "Delete" on an expense: the person who paid, an organiser of the trip, a site admin. This is who the database lets delete it (the person who
 * only added it for somebody else cannot, so they are not shown a button that would fail).
 */
export function canDeleteExpense(who: { userId: string | undefined; paidBy: string; isTripOrganizer: boolean; isSiteAdmin: boolean }): boolean {
  return !!who.userId && (who.userId === who.paidBy || who.isTripOrganizer || who.isSiteAdmin)
}
