/**
 * Pure logic for "Record a payment" (W5-B): the form's validation, the plain-words messages for what the database can refuse, and the button / toast wording.
 * No React and no network here, so every sentence is tested.
 */
import { parseMoneyInput } from '../../../lib/money/parseMoneyInput'
import { formatMoneyMinor } from '../lib/formatMoney'
import { ARCHIVED_REFUSAL } from '../../trip-lifecycle/lib/tripWritable'

export type PaymentDirection = 'i_paid' | 'they_paid'

export const PAYMENT_METHODS = ['Cash', 'Bank transfer', 'PayPal', 'Other'] as const // copy-ok: the name of a way to pay

export interface RecordPaymentForm {
  direction: PaymentDirection
  otherUserId: string
  amountText: string
  /** One of PAYMENT_METHODS. */
  method: string
  /** Used when `method` is 'Other'. */
  customMethod: string
  /** YYYY-MM-DD, the day it was paid. */
  paidOn: string
  note: string
}

export type RecordPaymentCheck =
  | { ok: true; amountMajor: number; amountMinor: number; method: string | null; note: string | null }
  | { ok: false; field: 'person' | 'amount' | 'date' | 'method'; reason: string; /** A blank amount: stay quiet until the person types. */ quiet: boolean }

/** A third decimal cannot be stored (143 item 9): said, for the currencies that have three, and null otherwise. */
export function thirdDecimalRefusal(value: number, currency: string): string | null {
  return Math.abs(value * 100 - Math.round(value * 100)) > 1e-6 ? `${currency} amounts can be saved with at most 2 decimal places.` : null
}

/** The most a hand-recorded payment can be dated ahead of today (the database allows one day for time zones). */
export function validateRecordPayment(form: RecordPaymentForm, currency: string, today: string): RecordPaymentCheck {
  if (!form.otherUserId) return { ok: false, field: 'person', reason: form.direction === 'i_paid' ? 'Choose who you paid.' : 'Choose who paid you.', quiet: true }
  const parsed = parseMoneyInput(form.amountText, currency)
  if (!parsed.ok) return { ok: false, field: 'amount', reason: parsed.reason, quiet: parsed.empty }
  if (parsed.minor <= 0) return { ok: false, field: 'amount', reason: 'Enter an amount above zero.', quiet: false }
  const third = thirdDecimalRefusal(parsed.value, currency)
  if (third) return { ok: false, field: 'amount', reason: third, quiet: false }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.paidOn)) return { ok: false, field: 'date', reason: 'Choose the day it was paid.', quiet: false }
  if (form.paidOn > today) return { ok: false, field: 'date', reason: "That day hasn't happened yet.", quiet: false }
  const method = form.method === 'Other' ? form.customMethod.trim() : form.method
  if (form.method === 'Other' && !method) return { ok: false, field: 'method', reason: 'Say how it was paid.', quiet: true }
  return { ok: true, amountMajor: parsed.value, amountMinor: parsed.minor, method: method || null, note: form.note.trim() || null }
}

/** What the primary button says: the outcome, not "Submit". */
export function recordButtonLabel(form: RecordPaymentForm, currency: string, otherName: string, check: RecordPaymentCheck): string {
  if (!check.ok) return 'Record payment'
  const money = formatMoneyMinor(check.amountMinor, currency)
  return form.direction === 'i_paid' ? `Record that I paid ${otherName} ${money}` : `Record that ${otherName} paid me ${money}`
}

/** The sentence under the form: what happens next, for whom. */
export function recordHint(direction: PaymentDirection, otherName: string): string {
  return direction === 'i_paid'
    ? `We'll email ${otherName} to ask them to confirm it arrived. It counts from now, shown as not confirmed yet.`
    : `This counts straight away: you are saying you received it, which only lowers what ${otherName} owes you.`
}

export function recordedToast(status: string, direction: PaymentDirection, otherName: string, replayed: boolean): { message: string; description?: string } {
  if (replayed) return { message: 'Payment recorded', description: 'It was already saved.' }
  return status === 'confirmed' || direction === 'they_paid'
    ? { message: 'Payment recorded', description: `${otherName}'s payment is counted.` }
    : { message: 'Payment recorded', description: `Not confirmed yet. ${otherName} is asked to confirm it.` }
}

/** The warning shown when the amount is more than the payer owes (plus 10%). */
export function overDebtWarning(figuresOwesMinor: number, currency: string, direction: PaymentDirection, otherName: string): string {
  const who = direction === 'i_paid' ? 'you owe' : `${otherName} owes`
  return figuresOwesMinor <= 0
    ? `By what's on the trip now ${direction === 'i_paid' ? 'you owe nothing' : `${otherName} owes nothing`}. Record it anyway if it is right.`
    : `That is more than the ${formatMoneyMinor(figuresOwesMinor, currency)} ${who} in total. Record it anyway if it is right.`
}

/** The question's first line. `mine` = the record on file is the viewer's own. */
export const duplicateTitle = (name: string, mine: boolean) => `${mine ? 'You' : name} already recorded this payment`

/** The payment asked about was removed while the question was open. */
export const GONE_TITLE = 'That earlier payment has since been removed'
export const GONE_LINE = 'So nothing has been saved. Record it now?'

/** Where that payment stands. `receiverName` is null when the viewer is the one receiving it. */
export function duplicateStatusLine(status: string, receiverName: string | null): string {
  if (status === 'confirmed') return 'It has been received and is counted.'
  return receiverName === null ? 'You haven’t confirmed it yet. “It’s the same one” confirms it.' : `${receiverName} hasn’t confirmed it yet.`
}

export const DELETED_REFUSAL = 'That person has deleted their account, so this can’t be recorded for them.'
export const PAYMENT_CHECK_FAILED = 'Couldn’t check that payment. Check your connection and try again.'

/** A refusal in plain words (by the database's hint). Never a raw message. */
export function recordPaymentErrorMessage(err: unknown): string {
  const e = err as { hint?: string; message?: string } | null
  switch (e?.hint) {
    case 'frozen':
      return 'Balances are frozen while people settle up, so the payments are the ones listed on Settle up. Mark one of those as paid, or ask an organiser to unfreeze.'
    case 'not_member':
      return "That person isn't on this trip, or you aren't."
    case 'not_party':
      return 'You can only record a payment you made or one you received.'
    case 'amount':
      return "That amount doesn't work for this currency. Check the decimals."
    case 'date':
      return "That day hasn't happened yet."
    case 'archived':
      return ARCHIVED_REFUSAL
    case 'account_deleted':
      return DELETED_REFUSAL
    case 'three_decimal_base':
      return e.message ?? "Settling up isn't available for trips in this currency yet."
    case 'client_id_taken':
      return "Couldn't record that payment. Close this and try again."
    case 'reload':
      return e.message ?? 'Payments are being updated. Reload the page and try again.'
    default:
      return "Couldn't record the payment. Check your connection and try again."
  }
}

/** Under a confirmed hand-recorded payment, for the person who paid and cannot remove it (ruling 181/2). */
export const confirmedRemovalLine = (receiverName: string, receiverCanAct = true, anOrganiser = true) => {
  const who = receiverCanAct ? `${receiverName} or an organiser can remove it.` : anOrganiser ? 'An organiser can remove it.' : 'There is no organiser to remove it.'
  return `${receiverName} has received it. ${who}`
}

/**
 * A refusal to remove a hand-recorded payment. `receiverName` is given when the viewer is not the receiver: the usual reason they are refused is that the receiver has
 * confirmed it. The receiver is told to ask an organiser (all a database without 20261230140000 lets them do for a payment they did not record).
 */
export function removePaymentErrorMessage(err: unknown, receiverName?: string): string {
  const e = err as { hint?: string; message?: string } | null
  switch (e?.hint) {
    case 'frozen':
      return 'Balances are frozen, so this payment is part of what people are settling. An organiser can unfreeze them first.'
    case 'not_allowed':
      // The same hint covers somebody who has been taken off the trip.
      if (e.message?.includes('not on this trip')) return 'You are not on this trip. Ask an organiser to add you.'
      return receiverName ? `${receiverName} has received it. Ask ${receiverName} or an organiser to remove it.` : "You can't remove this payment. Ask an organiser."
    case 'archived':
      return ARCHIVED_REFUSAL
    case 'not_recorded':
      return 'This one is from the list of who pays whom. Use "Take it back, I haven\'t sent it" on it instead.'
    case 'reload':
      return e.message ?? 'Payments are being updated. Reload the page and try again.'
    default:
      return "Couldn't remove the payment. Check your connection and try again."
  }
}

export const REMOVE_PAYMENT_TITLE = 'Remove this payment?'
export const removePaymentBody = (receiverName: string, confirmed: boolean, toReceiver = false) =>
  confirmed
    ? `It was recorded by hand and ${toReceiver ? 'you have' : `${receiverName} has`} already received it. Removing it means it is no longer counted.`
    : `It was recorded by hand, so there is no suggestion to go back to. ${receiverName} is no longer asked to confirm it.`
