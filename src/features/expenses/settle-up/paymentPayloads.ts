/** Pure builders for what the Settle up screens send about payments. Kept out of the components so the contract tests run the same code. */
import { deviceZone, wallTimeToInstant } from '../../../lib/time'
import type { PaymentRail } from './paymentDetails'

/** The Mark paid sheet's details for `set_payment_status` (the day is stored as midday on this device's clock). */
export function buildMarkPaidDetails(method: string, note: string, date: string) {
  return {
    payment_method: method || null,
    notes: note.trim() || null,
    settled_at: wallTimeToInstant(date, '12:00', deviceZone())?.toISOString(),
  }
}

/** "I paid" straight after opening a payment app. */
export function buildPayReturnDetails(method: string | null, now: Date = new Date()) {
  return { payment_method: method, notes: null, settled_at: now.toISOString() }
}

/** The free-text part of "How you'd like to be paid" (`users.payment_details`). */
export function buildOtherPaymentDetails(rails: PaymentRail[], notes: string) {
  return { rails: rails.filter((r) => r.label.trim() && r.value.trim()), notes: notes.trim() || undefined }
}

/** An old balance with someone, as `add_settlement_carryover` takes it: who owes whom follows the sign. */
export function buildCarryover(candidate: { sourceTripId: string; otherUserId: string; netAmount: number; currency: string }, userId: string) {
  const isOwedByOther = candidate.netAmount > 0
  return {
    source_trip_id: candidate.sourceTripId,
    from_user_id: isOwedByOther ? candidate.otherUserId : userId,
    to_user_id: isOwedByOther ? userId : candidate.otherUserId,
    amount: Math.abs(candidate.netAmount),
    currency: candidate.currency,
  }
}
