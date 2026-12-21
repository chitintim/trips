import { describe, it, expect } from 'vitest'
import { parseMoneyInput, parseDecimalInput, moneyToMajor, decimalOr } from './parseMoneyInput'

const ok = (text: string, currency: string, minor: number) => {
  const r = parseMoneyInput(text, currency)
  expect(r, `${text} ${currency}`).toMatchObject({ ok: true, minor })
}
const bad = (text: string, currency: string, reason?: RegExp) => {
  const r = parseMoneyInput(text, currency)
  expect(r.ok, `${text} ${currency}`).toBe(false)
  if (!r.ok && reason) expect(r.reason).toMatch(reason)
}

describe('parseMoneyInput: the decimal point', () => {
  it('reads plain and comma decimals the same', () => {
    ok('12.50', 'GBP', 1250)
    ok('12,50', 'GBP', 1250)
    ok('12.5', 'GBP', 1250)
    ok('12,5', 'GBP', 1250)
    ok('0.99', 'GBP', 99)
    ok('.99', 'GBP', 99)
    ok(',99', 'GBP', 99)
    ok('12', 'GBP', 1200)
    ok('12.', 'GBP', 1200)
  })
  it('both marks present: the last one is the decimal point', () => {
    ok('1,234.50', 'GBP', 123450)
    ok('1.234,50', 'GBP', 123450)
    ok('1,234,567.89', 'GBP', 123456789)
    ok('1.234.567,89', 'EUR', 123456789)
  })
  it('refuses a thousands mark that does not group by three', () => {
    bad('1,23.4', 'GBP')
    bad('12,34.50', 'GBP')
    bad('1.2345,50', 'GBP')
    bad('1,2,3', 'GBP')
  })
  it('refuses two decimal points', () => {
    bad('1.2.3', 'GBP')
    bad('1,234.56,7', 'GBP')
    bad('1.234,56.7', 'GBP')
  })
})

describe('parseMoneyInput: thousands', () => {
  it('a lone mark followed by exactly three digits is AMBIGUOUS (thousands or decimals) unless the currency has 0 or 3 decimals', () => {
    for (const [text, currency] of [['1,234', 'GBP'], ['1.234', 'GBP'], ['12,345', 'EUR'], ['123,456', 'USD'], ['1.000', 'GBP'], ['12.500', 'HKD']] as const) {
      const r = parseMoneyInput(text, currency)
      expect(r.ok, `${text} ${currency}`).toBe(false)
      expect(r.ok === false && r.ambiguous, `${text} ${currency}`).toBe(true)
    }
    ok('1,234', 'JPY', 1234) // no decimals at all: can only be thousands
    ok('1.234', 'JPY', 1234)
  })
  it('the ambiguous result names both readings, with the text to put in the field for each', () => {
    const r = parseMoneyInput('12.505', 'GBP')
    expect(r).toMatchObject({ ok: false, ambiguous: true, empty: false })
    if (r.ok || !r.ambiguous) throw new Error('expected ambiguous')
    expect(r.reason).toBe('Did you mean £12,505.00 or £12.51?')
    expect(r.choices.map((c) => c.text)).toEqual(['12505.00', '12.51'])
    expect(r.choices.map((c) => c.label)).toEqual(['£12,505.00', '£12.51'])
    // each choice, put back into the field, reads one way only
    ok('12505.00', 'GBP', 1250500)
    ok('12.51', 'GBP', 1251)
  })
  it('1.000 and 1,000 offer £1,000.00 or £1.00; rounding carries (9.999 -> 10.00)', () => {
    const a = parseMoneyInput('1.000', 'GBP')
    expect(a.ok === false && a.choices?.map((c) => c.text)).toEqual(['1000.00', '1.00'])
    const b = parseMoneyInput('9,999', 'EUR')
    expect(b.ok === false && b.choices?.map((c) => c.text)).toEqual(['9999.00', '10.00'])
    const c = parseMoneyInput('0.999', 'GBP') // leading zero: a decimal, three places, refused in words
    expect(c.ok === false && c.ambiguous).toBeFalsy()
  })
  it('unambiguous forms stay unambiguous', () => {
    ok('1,234.50', 'GBP', 123450)
    ok('1.234,50', 'EUR', 123450)
    ok('1,234,567', 'GBP', 123456700)
    ok('1.234.567', 'EUR', 123456700)
  })
  it('repeated marks are thousands', () => {
    ok('1,234,567', 'GBP', 123456700)
    ok('1.234.567', 'EUR', 123456700)
    ok('1,234,567', 'JPY', 1234567)
  })
  it('a currency with 3 decimals reads a lone mark and three digits as the decimals', () => {
    ok('1,234', 'KWD', 1234)
    ok('1.234', 'BHD', 1234)
    ok('1,5', 'KWD', 1500)
  })
  it('ignores spaces, no-break spaces and apostrophes', () => {
    ok('1 234,50', 'EUR', 123450)
    ok('1 234,50', 'EUR', 123450)
    ok("1'234.50", 'CHF', 123450)
    ok('1’234.50', 'CHF', 123450)
    ok('  12.50  ', 'GBP', 1250)
  })
  it('does not call "0,123" thousands', () => {
    bad('0,123', 'GBP', /GBP has 2 decimal places/)
    bad('0.125', 'GBP', /GBP has 2 decimal places/)
  })
})

describe('parseMoneyInput: more decimals than the currency has', () => {
  it('says so in plain words', () => {
    bad('12.5055', 'GBP', /GBP has 2 decimal places/)
    bad('12,5050', 'EUR', /EUR has 2 decimal places/)
    bad('1.5', 'JPY', /JPY has no decimal places/)
    bad('1,25', 'JPY', /JPY has no decimal places/)
    bad('1.2345', 'KWD', /KWD has 3 decimal places/)
  })
  it('trailing zeros are not precision', () => {
    ok('12.50', 'GBP', 1250)
    ok('12.5000', 'GBP', 1250)
    bad('12.505', 'GBP', /Did you mean/) // a lone mark and exactly three digits: asked, never guessed
    ok('12,00', 'JPY', 12)
    ok('12.0', 'JPY', 12)
  })
})

describe('parseMoneyInput: rejects what is not an amount', () => {
  it('blank is empty, not an error', () => {
    expect(parseMoneyInput('', 'GBP')).toMatchObject({ ok: false, empty: true })
    expect(parseMoneyInput('   ', 'GBP')).toMatchObject({ ok: false, empty: true })
  })
  it('letters, symbols, minus, exponent', () => {
    bad('abc', 'GBP')
    bad('£12', 'GBP', /numbers only/i)
    bad('12 GBP', 'GBP', /numbers only/i)
    bad('1e3', 'GBP', /numbers only/i)
    bad('-5', 'GBP', /minus/i)
    bad('+5', 'GBP')
    bad('.', 'GBP')
    bad(',', 'GBP')
    bad('..', 'GBP')
  })
  it('too large', () => {
    bad('1000000000', 'GBP', /too large/)
    ok('999999999.99', 'GBP', 99999999999)
  })
  it('never loses a penny to floating point', () => {
    ok('0.07', 'GBP', 7)
    ok('1.15', 'GBP', 115)
    ok('4.35', 'GBP', 435)
    ok('8.2', 'GBP', 820)
    expect(moneyToMajor('4.35', 'GBP')).toBe(4.35)
  })
  it('value is in major units', () => {
    expect(parseMoneyInput('12,50', 'GBP')).toEqual({ ok: true, value: 12.5, minor: 1250 })
    expect(parseMoneyInput('1234', 'JPY')).toEqual({ ok: true, value: 1234, minor: 1234 })
  })
  it('moneyToMajor gives 0 for blank or unreadable', () => {
    expect(moneyToMajor('', 'GBP')).toBe(0)
    expect(moneyToMajor('1.2.3', 'GBP')).toBe(0)
  })
})

describe('parseDecimalInput (percentages, shares, rates)', () => {
  it('a lone mark is always a decimal point (a rate of 1.234 is not 1234)', () => {
    expect(parseDecimalInput('1.234', { maxDecimals: 8 })).toEqual({ ok: true, value: 1.234 })
    expect(parseDecimalInput('1,234', { maxDecimals: 8 })).toEqual({ ok: true, value: 1.234 })
  })
  it('reads comma decimals', () => {
    expect(parseDecimalInput('33,33', { maxDecimals: 4 })).toEqual({ ok: true, value: 33.33 })
    expect(parseDecimalInput('0,0053', { maxDecimals: 8 })).toEqual({ ok: true, value: 0.0053 })
    expect(parseDecimalInput('0.8123', { maxDecimals: 8 })).toEqual({ ok: true, value: 0.8123 })
    expect(parseDecimalInput('1,5', { maxDecimals: 2 })).toEqual({ ok: true, value: 1.5 })
  })
  it('refuses too many decimals and junk', () => {
    expect(parseDecimalInput('1.23456789012', { maxDecimals: 8 }).ok).toBe(false)
    expect(parseDecimalInput('abc').ok).toBe(false)
    expect(parseDecimalInput('', {})).toMatchObject({ ok: false, empty: true })
  })
  it('decimalOr falls back', () => {
    expect(decimalOr('', 1)).toBe(1)
    expect(decimalOr('2,5', 1)).toBe(2.5)
    expect(decimalOr('x', 7)).toBe(7)
  })
})
