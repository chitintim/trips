import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resolveExpenseFxFields, splitBaseCurrencyAmount, fxForExpenseEdit, FxLookupError, FX_LOOKUP_MESSAGE } from './resolveExpenseFxFields'
import { fetchRate } from './fetchRate'

vi.mock('./fetchRate', () => ({ fetchRate: vi.fn() }))

const mockedFetchRate = vi.mocked(fetchRate)

beforeEach(() => {
  mockedFetchRate.mockReset()
})

describe('resolveExpenseFxFields', () => {
  it('same currency -> all-null fields, no fetch', async () => {
    const fx = await resolveExpenseFxFields({ amountMajor: 100, currency: 'GBP', baseCurrency: 'GBP', paymentDate: '2026-07-01' })
    expect(fx).toEqual({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
    expect(mockedFetchRate).not.toHaveBeenCalled()
  })

  it('manual override wins over any fetch and writes rate_source=manual + base_currency_amount', async () => {
    const fx = await resolveExpenseFxFields({
      amountMajor: 200,
      currency: 'EUR',
      baseCurrency: 'GBP',
      paymentDate: '2026-07-01',
      manualRate: 0.85,
    })
    expect(fx).toEqual({ fx_rate: 0.85, fx_rate_date: null, base_currency_amount: 170, rate_source: 'manual' })
    expect(mockedFetchRate).not.toHaveBeenCalled()
  })

  it('persists an auto-fetched rate (fx_rate, fx_rate_date, base_currency_amount, rate_source)', async () => {
    mockedFetchRate.mockResolvedValue({ rate: 0.0053, date: '2026-07-01', from: 'JPY', to: 'GBP', source: 'frankfurter' })
    const fx = await resolveExpenseFxFields({
      amountMajor: 10000,
      currency: 'JPY',
      baseCurrency: 'GBP',
      paymentDate: '2026-07-01',
      today: '2026-07-02',
    })
    expect(fx).toEqual({ fx_rate: 0.0053, fx_rate_date: '2026-07-01', base_currency_amount: 53, rate_source: 'frankfurter' })
    expect(mockedFetchRate).toHaveBeenCalledWith('2026-07-01', 'JPY', 'GBP', '2026-07-02')
  })

  it('fetch returning null -> null fields flagged lookupFailed (a write must stop on it)', async () => {
    mockedFetchRate.mockResolvedValue(null)
    const fx = await resolveExpenseFxFields({ amountMajor: 100, currency: 'EUR', baseCurrency: 'GBP', paymentDate: '2026-07-01' })
    expect(fx).toEqual({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, lookupFailed: true })
  })

  it('fetch throwing -> null fields flagged lookupFailed, never throws', async () => {
    mockedFetchRate.mockRejectedValue(new Error('network down'))
    const fx = await resolveExpenseFxFields({ amountMajor: 100, currency: 'EUR', baseCurrency: 'GBP', paymentDate: '2026-07-01' })
    expect(fx).toEqual({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, lookupFailed: true })
  })

  it('a successful lookup is never flagged', async () => {
    mockedFetchRate.mockResolvedValue({ rate: 0.85, date: '2026-07-01', from: 'EUR', to: 'GBP', source: 'db' })
    expect((await resolveExpenseFxFields({ amountMajor: 100, currency: 'EUR', baseCurrency: 'GBP', paymentDate: '2026-07-01' })).lookupFailed).toBeUndefined()
  })

  it('the converted figure is rounded once to the base currency minor unit, not a float product', async () => {
    mockedFetchRate.mockResolvedValue({ rate: 0.8571, date: '2026-07-01', from: 'EUR', to: 'GBP', source: 'db' })
    const fx = await resolveExpenseFxFields({ amountMajor: 33.33, currency: 'EUR', baseCurrency: 'GBP', paymentDate: '2026-07-01' })
    expect(fx.base_currency_amount).toBe(28.57)
  })

  it('zero/invalid manual rate falls through to auto fetch', async () => {
    mockedFetchRate.mockResolvedValue({ rate: 1.2, date: '2026-07-01', from: 'EUR', to: 'GBP', source: 'db' })
    const fx = await resolveExpenseFxFields({
      amountMajor: 10,
      currency: 'EUR',
      baseCurrency: 'GBP',
      paymentDate: '2026-07-01',
      manualRate: 0,
    })
    expect(fx.rate_source).toBe('db')
    expect(fx.fx_rate).toBe(1.2)
  })
})

describe('splitBaseCurrencyAmount', () => {
  it('converts a split amount with the resolved rate', () => {
    expect(splitBaseCurrencyAmount(50, { fx_rate: 0.5, fx_rate_date: '2026-07-01', base_currency_amount: 50, rate_source: 'frankfurter' })).toBe(25)
  })
  it('null when no rate resolved', () => {
    expect(splitBaseCurrencyAmount(50, { fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })).toBeNull()
  })
})

describe('fxForExpenseEdit', () => {
  const stored = { currency: 'EUR', amountMinor: 3000, payment_date: '2026-07-01', fx_rate: 0.85, fx_rate_date: '2026-07-01', base_currency_amount: 25.5, rate_source: 'frankfurter' }
  const base = { stored, currency: 'EUR', amountMajor: 30, paymentDate: '2026-07-01', baseCurrency: 'GBP', manualRate: null as number | null }
  it('nothing about the rate changed: sends no fx fields and does not look anything up (so a lookup that would fail cannot matter)', async () => {
    const resolve = vi.fn()
    const r = await fxForExpenseEdit({ ...base, resolve })
    expect(r.send).toBeNull()
    expect(r.forSplits).toEqual({ fx_rate: 0.85, fx_rate_date: '2026-07-01', base_currency_amount: 25.5, rate_source: 'frankfurter' })
    expect(resolve).not.toHaveBeenCalled()
  })
  it('a changed amount, currency, date or manual rate looks the rate up again', async () => {
    const resolve = vi.fn(async () => ({ fx_rate: 0.9, fx_rate_date: '2026-07-02', base_currency_amount: 27, rate_source: 'x' }))
    for (const change of [{ amountMajor: 31 }, { currency: 'USD' }, { paymentDate: '2026-07-02' }, { manualRate: 0.9 }]) {
      resolve.mockClear()
      const r = await fxForExpenseEdit({ ...base, ...change, resolve })
      expect(resolve).toHaveBeenCalledTimes(1)
      expect(r.send?.fx_rate).toBe(0.9)
    }
  })
  it('the same manual rate as stored is no change', async () => {
    const resolve = vi.fn()
    const r = await fxForExpenseEdit({ ...base, stored: { ...stored, rate_source: 'manual', fx_rate: 0.9 }, manualRate: 0.9, resolve })
    expect(r.send).toBeNull()
    expect(resolve).not.toHaveBeenCalled()
  })
  it('a changed amount and a failed lookup throws and sends nothing (the stored rate is never nulled)', async () => {
    const resolve = vi.fn(async () => ({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, lookupFailed: true }))
    await expect(fxForExpenseEdit({ ...base, amountMajor: 31, resolve })).rejects.toBeInstanceOf(FxLookupError)
    await expect(fxForExpenseEdit({ ...base, amountMajor: 31, resolve })).rejects.toMatchObject({ message: FX_LOOKUP_MESSAGE, hint: 'fx_rate_required' })
  })
  it('changing to the trip currency needs no lookup result and sends nulls', async () => {
    const resolve = vi.fn(async () => ({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null }))
    const r = await fxForExpenseEdit({ ...base, currency: 'GBP', resolve })
    expect(r.send).toEqual({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })
  })
})
