import { describe, expect, it } from 'vitest'
import { canBeMainCurrency, isMainCurrencyRefusal } from './mainCurrency'

describe('which currency a trip can be kept in', () => {
  it('follows the decimal places of the currency table, not a list of names', () => {
    for (const code of ['GBP', 'EUR', 'JPY', 'KRW', 'CHF']) expect(canBeMainCurrency(code), code).toBe(true)
    for (const code of ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND', 'CLF', 'kwd']) expect(canBeMainCurrency(code), code).toBe(false)
  })
  it('knows the server’s refusal wherever it is carried', () => {
    expect(isMainCurrencyRefusal({ hint: 'three_decimal_base' })).toBe(true)
    expect(isMainCurrencyRefusal({ code: 'three_decimal_base' })).toBe(true)
    expect(isMainCurrencyRefusal(new Error('three_decimal_base: not allowed'))).toBe(true)
    expect(isMainCurrencyRefusal(new Error('Failed to fetch'))).toBe(false)
    expect(isMainCurrencyRefusal(null)).toBe(false)
  })
})
