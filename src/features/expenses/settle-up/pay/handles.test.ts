import { describe, expect, it } from 'vitest'
import cases from './handleCases.json'
import { checkHandleForm, HANDLE_KEYS, isValidHandle, normaliseHandle, parseHandles, type HandleKey } from './handles'

/** The same judgement the SQL function makes: known keys, strings that pass, and both halves of a bank account. */
const accepts = (h: Record<string, unknown>) =>
  Object.entries(h).every(([k, v]) => (HANDLE_KEYS as readonly string[]).includes(k) && typeof v === 'string' && isValidHandle(k as HandleKey, v)) && 'uk_sort_code' in h === 'uk_account_number' in h

describe('payment handle validation (cases shared with the database)', () => {
  it.each(cases.valid)('accepts %o', (c) => expect(accepts(c)).toBe(true))
  it.each(cases.invalid)('refuses %o', (c) => expect(accepts(c as Record<string, unknown>)).toBe(false))

  it('tidies what people type, without repairing anything dangerous', () => {
    expect(normaliseHandle('monzo', ' https://monzo.me/samj/ ')).toBe('samj')
    expect(normaliseHandle('paypal', 'paypal.me/SamJ')).toBe('SamJ')
    expect(normaliseHandle('revolut', '@SamJ')).toBe('samj')
    expect(normaliseHandle('uk_sort_code', '12-34-56')).toBe('123456')
    expect(normaliseHandle('fps_id', '+852 9123 4567')).toBe('+85291234567')
    expect(checkHandleForm({ monzo: 'https://evil.test/samj' }).errors.monzo).toBeTruthy()
    expect(checkHandleForm({ paypal: 'javascript:alert(1)' }).handles).toEqual({})
  })

  it('wants both halves of a bank account, and says so under the missing one', () => {
    expect(checkHandleForm({ uk_sort_code: '12-34-56' }).errors.uk_account_number).toMatch(/both/)
    expect(checkHandleForm({ uk_sort_code: '12-34-56', uk_account_number: '1234 5678' })).toEqual({ handles: { uk_sort_code: '123456', uk_account_number: '12345678' }, errors: {} })
  })

  it('drops anything from the database that does not pass', () => {
    expect(parseHandles({ monzo: 'ok', paypal: '../x', payme_link: 'https://evil.test/a', other: 'x', revolut: 4 })).toEqual({ monzo: 'ok' })
    expect(parseHandles(null)).toEqual({})
  })
})
