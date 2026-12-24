/**
 * A trip's main currency is the one balances are kept and paid in, and payments are stored to two decimal places: a currency with more (KWD, BHD ...)
 * cannot be it. Costs in such a currency can still be added. The database refuses it too (error `three_decimal_base`).
 */
import { getCurrencyExponent } from '../../../lib/money/currencyExponent'

export const canBeMainCurrency = (code: string): boolean => getCurrencyExponent(code) <= 2

export const mainCurrencyRefusal = (code: string): string =>
  `Trips can't use ${code} as the main currency yet — pick another, and add costs in ${code} as you go.`

export function isMainCurrencyRefusal(error: unknown): boolean {
  const e = error as { hint?: unknown; code?: unknown; message?: unknown } | null | undefined
  return [e?.hint, e?.code, e?.message].some((v) => typeof v === 'string' && v.includes('three_decimal_base'))
}
