import { fromZonedInput, toZonedInput } from '../../../lib/time/zones'

/** The "Free cancellation until" field's value: the stored instant shown on the clock of `tz` ("2026-12-12T17:00"). */
export function deadlineFieldValue(stored: string | null | undefined, tz: string): string {
  return stored ? toZonedInput(stored, tz) : ''
}

/**
 * What to save for that field. A field the person did not change keeps the stored instant exactly (it is never re-derived from the clock text, which
 * cannot tell the two 01:30s of the autumn clock change apart and moved the instant by an hour on every re-save). A changed field is read on `tz`'s
 * clock; blank clears it.
 */
export function deadlineToSave(fieldValue: string, stored: string | null | undefined, tz: string): string | null {
  if (!fieldValue) return null
  if (stored && toZonedInput(stored, tz) === fieldValue) return stored
  return fromZonedInput(fieldValue, tz) ?? stored ?? null
}
