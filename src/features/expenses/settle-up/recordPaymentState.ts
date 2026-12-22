/**
 * What "Record a payment" remembers between taps: the id the save goes under, and the "already recorded" question while it shows.
 *
 * The rules: an id belongs to one payment as typed (person, direction, amount, currency, day). Change any of those and the question goes and a new id is chosen, so a changed
 * payment can never be answered "already saved" by the old one. "Record anyway" takes a new id too, and stops asking until the payment is changed again.
 */
import type { PossibleDuplicate } from '../../../lib/queries/useRecordPayment'
import type { RecordPaymentForm } from './recordPaymentLogic'

export interface RecordPaymentState {
  clientId: string
  /** `draftKey` of the payment the id belongs to. */
  key: string
  /** The person said "Record anyway". */
  insisted: boolean
  /** The question showing; `confirmOver` is what the refused save had already agreed to. */
  duplicate: { existing: PossibleDuplicate; confirmOver: boolean } | null
}

export type RecordPaymentEvent =
  | { type: 'open'; key: string; clientId: string }
  | { type: 'draft'; key: string; clientId: string }
  | { type: 'refused'; key: string; existing: PossibleDuplicate; confirmOver: boolean }
  | { type: 'anyway'; clientId: string }

export const draftKey = (form: RecordPaymentForm, currency: string) => JSON.stringify([form.direction, form.otherUserId, form.amountText, currency, form.paidOn])

export const openState = (key: string, clientId: string): RecordPaymentState => ({ clientId, key, insisted: false, duplicate: null })

export function recordPaymentState(state: RecordPaymentState, event: RecordPaymentEvent): RecordPaymentState {
  switch (event.type) {
    case 'open':
      return openState(event.key, event.clientId)
    case 'draft':
      return event.key === state.key ? state : openState(event.key, event.clientId)
    case 'refused':
      // a late answer about a payment that has since been changed is not a question about this one
      return event.key === state.key ? { ...state, duplicate: { existing: event.existing, confirmOver: event.confirmOver } } : state
    case 'anyway':
      return { ...state, clientId: event.clientId, insisted: true, duplicate: null }
  }
}
