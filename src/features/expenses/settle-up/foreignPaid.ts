/** "Paid in another currency?": the trip's own foreign currencies with the latest rate each, and what an amount in one of them comes to. */
import { amountToBaseMinor } from '../../../lib/money'

export interface TripRate {
  currency: string
  /** One unit of `currency` in the trip's currency, as stored on the expense. */
  rate: number
}

type Priced = { currency: string; fx_rate: number | null; fx_rate_date?: string | null; payment_date?: string | null }

/** Most recently priced first, one entry per currency. An expense with no rate yet offers nothing. */
export function tripForeignRates(expenses: ReadonlyArray<Priced>, baseCurrency: string): TripRate[] {
  const day = (e: Priced) => e.fx_rate_date ?? e.payment_date ?? ''
  const out: TripRate[] = []
  for (const e of [...expenses].sort((a, b) => day(b).localeCompare(day(a)))) {
    if (e.currency === baseCurrency || e.fx_rate == null || out.some((r) => r.currency === e.currency)) continue
    out.push({ currency: e.currency, rate: e.fx_rate })
  }
  return out
}

/** The ledger's own conversion (ledger.ts), so the figure filled in is the one an expense of that amount would show. */
export const inTripCurrencyMinor = (amount: number, rate: TripRate, baseCurrency: string): number => amountToBaseMinor(amount, rate.currency, baseCurrency, rate.rate)
