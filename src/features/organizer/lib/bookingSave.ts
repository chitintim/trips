import { fromZonedInput } from '../../../lib/time'
import { largestRemainderDistribute, toMinorUnits, fromMinorUnits } from '../../../lib/money'

/**
 * Pure builders for what the booking sheet sends to `save_booking` (W2-E): one call that makes the booking, its plan entry, its expense and the links, or nothing.
 * Kept out of the component so the payloads can be tested without rendering it.
 */

export interface BookingFormFields {
  title: string
  vendor: string
  confirmationRef: string
  amount: string
  currency: string
  bookingDate: string
  /** Optional last day (check-out or return), YYYY-MM-DD. */
  endDate: string
  cancellationDeadline: string
  refundable: boolean
  status: string
  notes: string
  optionId: string
  placeId: string | null
  /** Storage path of the ticket or PDF, '' for none. */
  documentPath?: string
}

/** Why the end date cannot be saved, or null when it is fine. The database applies the same rule. */
export function endDateProblem(bookingDate: string, endDate: string): string | null {
  if (!endDate) return null
  if (!bookingDate) return 'Add a start date before the end date.'
  return endDate < bookingDate ? 'The end date must be on or after the start.' : null
}

/**
 * The booking row's columns. `cancellationDeadline` is a datetime-local value read on the TRIP's clock (rule 3 of docs/TIME.md). On an edit it is sent only when
 * the person changed it (`seedDeadline` is what the field showed when the sheet opened): saving the sheet no longer moves the deadline by the viewer's UTC offset.
 * `end_date` is sent only when the person set or changed it (null when cleared), so saving still works against a database without that column.
 */
export function buildBookingColumns(
  values: BookingFormFields,
  opts: { baseCurrency: string; tripZone: string; tripId?: string; editing: boolean; seedDeadline: string; seedEndDate?: string; seedDocumentPath?: string }
): Record<string, unknown> {
  const amount = values.amount.trim() === '' ? null : Number(values.amount)
  const deadlineChanged = !opts.editing || values.cancellationDeadline !== opts.seedDeadline
  const endDate = values.endDate ?? '' // a draft saved before this field existed has none
  const endDateChanged = endDate !== (opts.editing ? (opts.seedEndDate ?? '') : '')
  const documentPath = values.documentPath ?? ''
  const documentChanged = documentPath !== (opts.editing ? (opts.seedDocumentPath ?? '') : '')
  return {
    ...(opts.editing ? {} : { trip_id: opts.tripId }),
    title: values.title.trim(),
    vendor: values.vendor.trim() || null,
    confirmation_ref: values.confirmationRef.trim() || null,
    amount,
    currency: values.currency || opts.baseCurrency,
    booking_date: values.bookingDate || null,
    ...(endDateChanged ? { end_date: endDate || null } : {}),
    ...(documentChanged ? { document_url: documentPath || null } : {}),
    ...(deadlineChanged ? { cancellation_deadline: values.cancellationDeadline ? fromZonedInput(values.cancellationDeadline, opts.tripZone) : null } : {}),
    refundable: values.refundable,
    status: values.status,
    notes: values.notes.trim() || null,
    place_id: values.placeId,
    option_id: values.optionId || null,
  }
}

/** The plan entry that goes with a new booking, on the booking date. */
export function buildBookingEvent(id: string, values: BookingFormFields, placeName: string | null): Record<string, unknown> {
  const vendor = values.vendor.trim()
  return {
    id,
    title: values.title.trim(),
    event_date: values.bookingDate,
    location: placeName,
    place_id: values.placeId,
    description: vendor ? `Booked with ${vendor}` : null,
  }
}

export interface LinkedExpenseInput {
  /** The expense id: made when the sheet opened, so a retry cannot make a second expense. */
  id: string
  description: string
  amount: number
  currency: string
  /** YYYY-MM-DD. The caller passes `values.bookingDate || todayLocal()`. */
  date: string
  placeId: string | null
  vendor: string | null
  paidBy: string
  /** Everyone who is in (the same in-scope rule as new-expense defaults). The payer alone when nobody else is. */
  splitUserIds: string[]
  /** Exchange-rate fields for a foreign-currency booking (null for the trip's own currency). */
  fx?: { fx_rate: number | null; fx_rate_date: string | null; base_currency_amount: number | null; rate_source: string | null } | null
}

/** The `p_expense` envelope: paid by the person saving, split equally in minor units (largest remainder), never in floating point. */
export function buildLinkedExpense(e: LinkedExpenseInput): { id: string; expense: Record<string, unknown>; splits: Array<Record<string, unknown>> } {
  const people = e.splitUserIds.length > 0 ? e.splitUserIds : [e.paidBy]
  const shares = largestRemainderDistribute(toMinorUnits(e.amount, e.currency), people.map(() => 1))
  return {
    id: e.id,
    expense: {
      description: e.description,
      amount: e.amount,
      currency: e.currency,
      paid_by: e.paidBy,
      payment_date: e.date,
      category: 'other',
      participant_ids: people,
      place_id: e.placeId,
      vendor_name: e.vendor,
      ...(e.fx ? { fx_rate: e.fx.fx_rate, fx_rate_date: e.fx.fx_rate_date, base_currency_amount: e.fx.base_currency_amount, rate_source: e.fx.rate_source } : {}),
    },
    splits: people.map((userId, i) => ({ user_id: userId, amount: fromMinorUnits(shares[i], e.currency), split_type: 'equal' })),
  }
}
