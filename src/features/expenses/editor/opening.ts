/**
 * The currency a new expense opens in: the one this person used last on this trip; else, while the trip is on, the currency of its newest expense; else the
 * trip's own. A scan and a restored draft both come after this and win. Kept on the device under the person's and the trip's ids (wiped at sign-out).
 */
import { CURRENCY_LIST } from '../lib/currencyList'

export const currencyKey = (userId: string, tripId: string) => `trips.expense.currency.${userId}.${tripId}`
const known = (code: string | null | undefined): code is string => !!code && CURRENCY_LIST.some((c) => c.code === code)

export function lastCurrency(userId: string | undefined, tripId: string): string | null {
  try {
    const code = userId ? window.localStorage.getItem(currencyKey(userId, tripId)) : null
    return known(code) ? code : null
  } catch {
    return null
  }
}

/** Written after a new expense is saved. */
export function rememberCurrency(userId: string, tripId: string, code: string): void {
  try {
    window.localStorage.setItem(currencyKey(userId, tripId), code)
  } catch {
    // Storage blocked: the next expense opens as it did before there was any.
  }
}

export function openingCurrency(input: {
  remembered: string | null
  trip: { base_currency: string; start_date?: string | null; end_date?: string | null }
  expenses: ReadonlyArray<{ currency: string; created_at?: string | null }>
  today: string
}): string {
  const { remembered, trip, expenses, today } = input
  if (remembered) return remembered
  const underWay = !!trip.start_date && !!trip.end_date && trip.start_date <= today && today <= trip.end_date
  const newest = underWay ? [...expenses].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]?.currency : null
  return known(newest) ? newest : trip.base_currency
}

/** Up to two chips beside the amount: the last used and the trip's, where they are not what the amount is in already. */
export function currencyChips(current: string, last: string | null, base: string): string[] {
  return [...new Set([last, base].filter((c): c is string => !!c && c !== current))]
}
