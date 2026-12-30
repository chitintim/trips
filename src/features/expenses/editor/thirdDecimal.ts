/** Money columns are numeric(10,2) (review 143 item 9 as corrected): a third decimal is refused in words, never rounded by the database. */
import { getCurrencyExponent } from '../../../lib/money'

export function thirdDecimalMessage(minor: number, currency: string): string | null {
  const exp = getCurrencyExponent(currency)
  return exp > 2 && minor % 10 ** (exp - 2) !== 0 ? `${currency} amounts can be saved with at most 2 decimal places.` : null
}
