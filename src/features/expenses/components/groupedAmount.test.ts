import { describe, expect, it } from 'vitest'
import { groupedAmount, saysItself } from './groupedAmount'

describe('amount boxes', () => {
  it.each([
    ['18400', 'JPY', '18,400'],
    ['1234567.5', 'GBP', '1,234,567.5'],
    ['189', 'GBP', '189'],
    ['12,50', 'GBP', '12,50'],
    ['1.234', 'JPY', '1.234'],
    ['12.505', 'GBP', '12.505'],
    ['', 'GBP', ''],
  ])('"%s" %s is shown as "%s" once left', (text, currency, shown) => {
    expect(groupedAmount(text, currency)).toBe(shown)
  })

  it('says "= ..." only where the box does not', () => {
    expect(saysItself('189', 'GBP')).toBe(true)
    expect(saysItself('12,50', 'GBP')).toBe(false)
    expect(saysItself('1.234', 'JPY')).toBe(false)
  })
})
