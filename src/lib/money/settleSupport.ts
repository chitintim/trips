/**
 * The database keeps payments, splits and carried balances to two decimal places (numeric(10,2)). A trip in a currency with three (KWD, BHD ...) can be
 * read, but nothing is settled on it: a payment could not be stored as it is shown.
 */
import { getCurrencyExponent } from './currencyExponent'

/** What a stored amount can hold, in decimal places, for this currency. */
export const storedDecimals = (currency: string): number => Math.min(getCurrencyExponent(currency), 2)

/** The one sentence said instead of any way of paying, freezing or carrying a balance over; null where settling up works. */
export function settleUnavailable(baseCurrency: string): string | null {
  return getCurrencyExponent(baseCurrency) > 2 ? `Settling up isn't available for trips in ${baseCurrency} yet.` : null
}
