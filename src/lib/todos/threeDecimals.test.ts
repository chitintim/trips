/** Review 132 S3: the smallest debt a currency can hold is one of its own minor units, and it is printed with its own decimals. */
import { EVERYBODY_ASKED } from '../../test/payPermit'
import { describe, expect, it } from 'vitest'
import { computeInfo } from './computeTodos'
import { formatMoney } from './copy'

const owes = (amount: number, base: string) => {
  const trip = { id: 't', name: 'T', status: 'trip_completed', start_date: '2026-01-01', end_date: '2026-01-02', base_currency: base, settlement_snapshot: null, created_by: 'a' }
  const snapshot = { trip, participants: [{ user_id: 'b', active: true }], sections: [], votes: [], actions: [], checklists: [], expenses: [], settlements: [], balances: { b: -amount }, asks: EVERYBODY_ASKED, travelEvents: [], bookings: [] }
  return computeInfo(snapshot as never, 'b', new Date('2026-02-01')).map((i) => i.text)
}

describe('money in to-dos', () => {
  it.each([
    ['JPY', 1, '¥1'],
    ['GBP', 0.01, '£0.01'],
    ['KWD', 0.001, 'KWD 0.001'],
    ['KWD', 0.009, 'KWD 0.009'],
  ])('%s %f is one minor unit or more, so it is owed', (currency, amount, words) => {
    expect(owes(amount, currency)).toHaveLength(1)
    expect(owes(amount, currency)[0].replace(/\s/g, ' ')).toContain(words)
  })

  it.each([
    ['JPY', 0.4],
    ['GBP', 0.004],
    ['KWD', 0.0004],
  ])('%s %f is less than a minor unit: nothing', (currency, amount) => expect(owes(amount, currency)).toEqual([]))

  it('keeps every decimal the currency has, and none it has not', () => {
    const said = (n: number, c: string) => formatMoney(n, c).replace(/\s/g, ' ')
    expect(said(1.996, 'KWD')).toBe('KWD 1.996')
    expect(said(328.003, 'KWD')).toBe('KWD 328.003')
    expect(said(328, 'KWD')).toBe('KWD 328.000')
    expect(said(120, 'GBP')).toBe('£120.00')
    expect(said(1.999, 'GBP')).toBe('£2.00')
    expect(said(4698.61, 'GBP')).toBe('£4,698.61')
    expect(said(15000, 'JPY')).toBe('¥15,000')
    expect(said(15000.4, 'JPY')).toBe('¥15,000')
  })
})
