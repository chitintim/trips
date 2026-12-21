import { describe, expect, it } from 'vitest'
import { amountToBaseMinor, convertToBaseMinor, distributeByWeights, parseDecimal, planShares, toMinorExact } from './ledger'

describe('parseDecimal', () => {
  it('reads decimal text and numbers exactly', () => {
    expect(parseDecimal('12.50')).toEqual({ mant: 1250n, scale: 2 })
    expect(parseDecimal(0.8333)).toEqual({ mant: 8333n, scale: 4 })
    expect(parseDecimal(-3)).toEqual({ mant: -3n, scale: 0 })
    expect(parseDecimal(1e-7)).toEqual({ mant: 1n, scale: 7 })
    expect(parseDecimal(1.5e21)).toEqual({ mant: 15n * 10n ** 20n, scale: 0 })
    expect(parseDecimal(0.004615952732644018)).toEqual({ mant: 4615952732644018n, scale: 18 })
  })
  it('refuses anything that is not a finite decimal', () => {
    expect(() => parseDecimal(Number.NaN)).toThrow()
    expect(() => parseDecimal(Infinity)).toThrow()
    expect(() => parseDecimal('abc')).toThrow()
    expect(() => parseDecimal('')).toThrow()
    expect(() => parseDecimal('1,5')).toThrow()
  })
})

describe('toMinorExact', () => {
  it('rounds half away from zero from the decimal text, not from float maths', () => {
    expect(toMinorExact(1.005, 'GBP')).toBe(101) // floats say 100
    expect(toMinorExact('1.005', 'GBP')).toBe(101)
    expect(toMinorExact(-1.005, 'GBP')).toBe(-101)
    expect(toMinorExact(487.305, 'GBP')).toBe(48731)
    expect(toMinorExact(0.285, 'GBP')).toBe(29)
  })
  it('follows the currency exponent (0, 2, 3 decimals)', () => {
    expect(toMinorExact(12000, 'JPY')).toBe(12000)
    expect(toMinorExact(0.5, 'JPY')).toBe(1)
    expect(toMinorExact(12.345, 'KWD')).toBe(12345)
    expect(toMinorExact(12.3456, 'KWD')).toBe(12346)
  })
})

describe('convertToBaseMinor', () => {
  it('converts across exponents', () => {
    expect(convertToBaseMinor(1000, 'EUR', 'GBP', '0.8333')).toBe(833) // EUR 10.00 -> GBP 8.33
    expect(convertToBaseMinor(12000, 'JPY', 'GBP', '0.005')).toBe(6000) // JPY 12,000 -> GBP 60.00
    expect(convertToBaseMinor(1000, 'GBP', 'JPY', '190')).toBe(1900) // GBP 10.00 -> JPY 1,900
    expect(convertToBaseMinor(1234, 'EUR', 'KWD', '0.3333')).toBe(4113) // EUR 12.34 -> KWD 4.113 (4.1131 rounded)
    expect(convertToBaseMinor(12345, 'KWD', 'GBP', '2.5712')).toBe(3174)
  })
  it('does not change a same-currency amount', () => {
    for (const [ccy, v] of [['GBP', 1234], ['JPY', 5000], ['KWD', 10005]] as const) expect(convertToBaseMinor(v, ccy, ccy, 1)).toBe(v)
  })
  it('rounds half away from zero at the exact tie, negatives mirror positives', () => {
    expect(convertToBaseMinor(54600, 'EUR', 'GBP', '0.8925')).toBe(48731) // 487.305 exactly
    expect(convertToBaseMinor(-54600, 'EUR', 'GBP', '0.8925')).toBe(-48731)
  })
  it('keeps every digit of an 18-decimal live rate', () => {
    expect(convertToBaseMinor(98765, 'JPY', 'GBP', '0.004615952732644018')).toBe(45589) // 455.8946
    expect(amountToBaseMinor(98765, 'JPY', 'GBP', 0.004615952732644018)).toBe(45589)
  })
  it('refuses a non-integer minor amount', () => {
    expect(() => convertToBaseMinor(1.5, 'GBP', 'GBP', 1)).toThrow()
  })
})

describe('distributeByWeights', () => {
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0)
  it('shares by largest remainder and the shares add up exactly', () => {
    const m = distributeByWeights(1000, [{ key: 'a', weight: 1 }, { key: 'b', weight: 1 }, { key: 'c', weight: 1 }])!
    expect([...m.values()].sort()).toEqual([333, 333, 334])
    expect(sum(m)).toBe(1000)
  })
  it('gives equal remainders to the smaller key first', () => {
    const m = distributeByWeights(1, [{ key: 'c', weight: 1 }, { key: 'a', weight: 1 }, { key: 'b', weight: 1 }])!
    expect(m.get('a')).toBe(1)
    expect(m.get('b')).toBe(0)
    expect(m.get('c')).toBe(0)
    const m2 = distributeByWeights(2, [{ key: 'c', weight: 1 }, { key: 'a', weight: 1 }, { key: 'b', weight: 1 }])!
    expect([m2.get('a'), m2.get('b'), m2.get('c')]).toEqual([1, 1, 0])
  })
  it('is independent of the order the rows arrive in, and adds a person\'s rows together', () => {
    const rows = [{ key: 'u2', weight: 233 }, { key: 'u1', weight: 334 }, { key: 'u3', weight: 333 }, { key: 'u2', weight: 100 }]
    const a = distributeByWeights(833, rows)!
    const b = distributeByWeights(833, [...rows].reverse())!
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort())
    expect(sum(a)).toBe(833)
  })
  it('handles negative totals, zero totals, zero and negative weights', () => {
    expect(sum(distributeByWeights(-1000, [{ key: 'a', weight: 1 }, { key: 'b', weight: 2 }])!)).toBe(-1000)
    expect(distributeByWeights(0, [{ key: 'a', weight: 1 }])!.get('a')).toBe(0)
    const m = distributeByWeights(10, [{ key: 'a', weight: 0 }, { key: 'b', weight: -5 }, { key: 'c', weight: 3 }])!
    expect(m.get('c')).toBe(10)
    expect(m.has('a')).toBe(false)
  })
  it('returns null when nobody has any weight', () => {
    expect(distributeByWeights(100, [])).toBeNull()
    expect(distributeByWeights(100, [{ key: 'a', weight: 0 }])).toBeNull()
  })
  it('stays exact on large amounts', () => {
    const m = distributeByWeights(9_007_199_254_740_000, [{ key: 'a', weight: 3 }, { key: 'b', weight: 7 }, { key: 'c', weight: 11 }])!
    expect(sum(m)).toBe(9_007_199_254_740_000)
  })
  it('refuses a non-integer total', () => {
    expect(() => distributeByWeights(1.5, [{ key: 'a', weight: 1 }])).toThrow()
  })
})

describe('planShares', () => {
  it('the reviewer example: EUR 10.00 at 0.8333 three ways shares GBP 8.33 as 278 + 278 + 277', () => {
    const base = convertToBaseMinor(1000, 'EUR', 'GBP', '0.8333')
    const shares = planShares(base, [{ userId: 'a', amountSrcMinor: 334 }, { userId: 'b', amountSrcMinor: 333 }, { userId: 'c', amountSrcMinor: 333 }], 'a')
    expect(base).toBe(833)
    expect([...shares.values()].reduce((x, y) => x + y, 0)).toBe(833)
    expect(shares.get('a')).toBe(278)
  })
  it('the payer carries an expense that has no split weight', () => {
    expect(planShares(500, [], 'p')).toEqual(new Map([['p', 500]]))
    expect(planShares(500, [{ userId: 'x', amountSrcMinor: 0 }], 'p')).toEqual(new Map([['p', 500]]))
  })
  it('scales shares to the expense total when the split rows do not add up to it', () => {
    const shares = planShares(9000, [{ userId: 'a', amountSrcMinor: 2000 }, { userId: 'b', amountSrcMinor: 3000 }, { userId: 'c', amountSrcMinor: 2000 }], 'a')
    expect([...shares.values()].reduce((x, y) => x + y, 0)).toBe(9000)
  })
})
