import { describe, expect, it } from 'vitest'
import { inTripCurrencyMinor, tripForeignRates } from './foreignPaid'

describe('paid in another currency', () => {
  const e = (currency: string, fx_rate: number | null, fx_rate_date: string) => ({ currency, fx_rate, fx_rate_date })
  it('offers each foreign currency at its latest rate, newest first', () => {
    expect(tripForeignRates([e('JPY', 0.005, '2027-01-02'), e('JPY', 0.0052, '2027-01-05'), e('EUR', 0.85, '2027-01-03'), e('GBP', 1, '2027-01-09'), e('CHF', null, '2027-01-09')], 'GBP')).toEqual([
      { currency: 'JPY', rate: 0.0052 },
      { currency: 'EUR', rate: 0.85 },
    ])
  })
  it('converts the way the ledger does', () => {
    expect(inTripCurrencyMinor(230000, { currency: 'JPY', rate: 0.0052 }, 'GBP')).toBe(119600)
  })
})
