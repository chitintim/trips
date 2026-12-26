import { PERMIT } from '../../../../test/payPermit'
import { describe, expect, it } from 'vitest'
import { amountText, paymentReference, payOptions, PROVIDERS, unusableProviders } from './providers'
import type { PaymentHandles } from './handles'

const ALL: PaymentHandles = {
  monzo: 'samj', paypal: 'SamJ', revolut: 'samj', wise: 'https://wise.com/pay/me/samj1', fps_id: '1234567', fps_name: 'Chan Tai Man',
  payme_link: 'https://payme.hsbc.com.hk/1/AbC', uk_account_name: 'Sam Jones', uk_sort_code: '123456', uk_account_number: '12345678',
}
const urls = (h: PaymentHandles, minor: number, currency: string) => Object.fromEntries(payOptions(PERMIT, h, minor, currency, 'Japow 2027').filter((o) => o.url).map((o) => [o.id, o.url]))

describe('amounts are written exactly, with the currency’s own decimals', () => {
  it.each([
    [5200, 'GBP', '52.00'], [5, 'GBP', '0.05'], [100001, 'EUR', '1000.01'], [5200, 'JPY', '5200'], [1234, 'KWD', '1.234'], [999999999, 'HKD', '9999999.99'],
  ])('%i %s -> %s', (minor, currency, text) => expect(amountText(minor, currency)).toBe(text))
  it('refuses a fraction of a penny, zero and negatives', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) expect(() => amountText(bad, 'GBP')).toThrow()
  })
})

describe('links per provider', () => {
  it('GBP', () => {
    expect(urls(ALL, 5200, 'GBP')).toEqual({
      monzo: 'https://monzo.me/samj',
      paypal: 'https://paypal.me/SamJ/52.00GBP',
      revolut: 'https://revolut.me/samj',
      wise: 'https://wise.com/pay/me/samj1',
    })
    expect(payOptions(PERMIT, ALL, 5200, 'GBP', 'Japow 2027').map((o) => o.id)).toEqual(['monzo', 'paypal', 'revolut', 'wise', 'uk_bank'])
  })
  it('HKD offers FPS and PayMe, never Monzo or a UK bank', () => {
    expect(payOptions(PERMIT, ALL, 12345, 'HKD', 'x').map((o) => o.id)).toEqual(['paypal', 'revolut', 'wise', 'payme', 'fps'])
    expect(urls(ALL, 12345, 'HKD').paypal).toBe('https://paypal.me/SamJ/123.45HKD')
    expect(urls(ALL, 12345, 'HKD').payme).toBe('https://payme.hsbc.com.hk/1/AbC')
    expect(unusableProviders(ALL, 'HKD')).toEqual(['Monzo', 'Bank transfer'])
  })
  it('whole-number currencies: yen is sent whole; a forint or Taiwan dollar with a fraction is never rounded into a link', () => {
    expect(urls(ALL, 5200, 'JPY').paypal).toBe('https://paypal.me/SamJ/5200JPY')
    expect(urls(ALL, 500000, 'HUF').paypal).toBe('https://paypal.me/SamJ/5000HUF')
    const fraction = payOptions(PERMIT, ALL, 500050, 'TWD', 'x').find((o) => o.id === 'paypal')!
    expect(fraction).toMatchObject({ url: 'https://paypal.me/SamJ', amountInLink: false })
  })
  it('a currency nobody takes offers nothing', () => {
    expect(payOptions(PERMIT, ALL, 100, 'INR', 'x')).toEqual([])
    expect(PROVIDERS.paypal.currencies).not.toContain('CNY')
  })
  it('only PayPal carries an amount (the only format confirmed from the provider)', () => {
    expect(Object.entries(PROVIDERS).filter(([, p]) => p.amountInLink).map(([id]) => id)).toEqual(['paypal'])
  })
  it('a handle that does not pass makes no button at all', () => {
    expect(payOptions(PERMIT, { monzo: 'sam/999', paypal: 'a?b', revolut: '../x', wise: 'https://wise.com.evil.test/pay/x', payme_link: 'javascript:alert(1)' }, 100, 'GBP', 'x')).toEqual([])
  })
  it('copy details: bank with amount and reference, FPS id alone, Wise email alone', () => {
    const copy = (h: PaymentHandles, c: string) => payOptions(PERMIT, h, 5200, c, 'Japow 2027').map((o) => o.copyText)
    expect(copy({ uk_account_name: 'Sam Jones', uk_sort_code: '123456', uk_account_number: '12345678' }, 'GBP')).toEqual([
      'Sam Jones\nSort code 12-34-56\nAccount number 12345678\nAmount GBP 52.00\nReference Japow 2027',
    ])
    expect(copy({ fps_id: '1234567', fps_name: 'Chan' }, 'HKD')).toEqual(['1234567'])
    expect(copy({ wise: 'a@b.co' }, 'GBP')).toEqual(['a@b.co'])
  })
})

describe('reference', () => {
  it.each([
    ['Japow 2027', 'Japow 2027'],
    ['Zürich & Genève: the long one!', 'Zurich Geneve the'],
    ['北海道', 'Trip'],
    ['a<script>?x=1&y=2', 'a script x 1 y 2'],
  ])('%s -> %s', (name, ref) => {
    expect(paymentReference(name)).toBe(ref)
    expect(paymentReference(name).length).toBeLessThanOrEqual(18)
  })
})

describe('the reference', () => {
  it("starts with the payer's first name, still at most 18 letters, digits and spaces", () => {
    expect(paymentReference('Japow 2027', 'Priya Raman')).toBe('Priya Japow 2027')
    expect(paymentReference('Sicily sailing trip', 'Zoë-Anne Smith')).toBe('Zoe Anne Sicily sa')
    expect(paymentReference('Japow 2027', '')).toBe('Japow 2027')
    expect(paymentReference("Jun's: ski!", 'Jun')).toMatch(/^[A-Za-z0-9 ]{1,18}$/)
  })
})
