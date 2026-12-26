import { PERMIT } from '../../../test/payPermit'
const asked = () => PERMIT
import { describe, it, expect } from 'vitest'
import { buildExpenseLedgerCsv, buildSettlementSummaryCsv, csvEscape } from './csvExport'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

const st = (id: string, from: string, to: string, notes: string): Settlement =>
  ({ id, from_user_id: from, to_user_id: to, amount: 5, currency: 'GBP', status: 'confirmed', settled_at: null, notes }) as unknown as Settlement

describe('settlement CSV memos', () => {
  const rows = [st('1', 'a', 'b', 'refund due'), st('2', 'c', 'd', 'private')]
  it('keeps memos only where the viewer may see them', () => {
    const csv = buildSettlementSummaryCsv(rows, (id) => id, asked, (s) => s.from_user_id === 'a' || s.to_user_id === 'a')
    expect(csv).toContain('refund due')
    expect(csv).not.toContain('private')
  })
  it('includes everything by default', () => {
    expect(buildSettlementSummaryCsv(rows, (id) => id, asked)).toContain('private')
  })
})

describe('expense ledger CSV', () => {
  const exp = (over: Partial<ExpenseWithDetails>): ExpenseWithDetails =>
    ({
      id: 'e1', description: 'Dinner', amount: 10, currency: 'EUR', fx_rate: 0.8333, base_currency_amount: 8.333, paid_by: 'a', payment_date: '2026-08-01', category: 'food', vendor_name: null,
      ai_parsed: false, status: null, splits: [{ user_id: 'a', amount: 3.34 }, { user_id: 'b', amount: 3.33 }, { user_id: 'c', amount: 3.33 }], line_items: [], claims: [], allocation_link: null, ...over,
    }) as unknown as ExpenseWithDetails

  it('fills the base amount and currency from the ledger, rounded the one way', () => {
    const csv = buildExpenseLedgerCsv([exp({})], (id) => id, 'GBP').split('\n')
    expect(csv[0]).toContain('Base currency')
    expect(csv[1]).toContain(',10,EUR,8.33,GBP,')
  })
  it('leaves the base amount empty for an expense with no exchange rate yet', () => {
    const csv = buildExpenseLedgerCsv([exp({ fx_rate: null, base_currency_amount: null })], (id) => id, 'GBP').split('\n')
    expect(csv[1]).toContain(',10,EUR,,,')
  })
  it('keeps the stored amount when no base currency is passed', () => {
    expect(buildExpenseLedgerCsv([exp({})], (id) => id).split('\n')[1]).toContain(',10,EUR,8.333,')
  })
  it('stops text that starts with = + - or @ from running as a spreadsheet formula', () => {
    const csv = buildExpenseLedgerCsv([exp({ description: '=HYPERLINK("http://x","y")', vendor_name: '+44 taxi' })], (id) => id, 'GBP')
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""y"")"`)
    expect(csv).toContain("'+44 taxi")
    expect(csv).not.toContain(',=HYPERLINK')
  })
})

describe('csvEscape formula guard', () => {
  it('prefixes a single quote on text that could run as a formula', () => {
    for (const t of ['=SUM(A1)', '+1 night', '-', '-cash', '@home', '\tx', '=HYPERLINK("http://x")']) {
      expect(csvEscape(t).replace(/^"/, '')).toMatch(/^'/)
    }
    expect(csvEscape('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"')
  })
  it('leaves numbers, numeric text and ordinary text alone', () => {
    expect(csvEscape(12.5)).toBe('12.5')
    expect(csvEscape(-12.5)).toBe('-12.5')
    expect(csvEscape('-12.50')).toBe('-12.50')
    expect(csvEscape('+3')).toBe('+3')
    expect(csvEscape('Dinner')).toBe('Dinner')
    expect(csvEscape('Dinner - drinks')).toBe('Dinner - drinks')
    expect(csvEscape(null)).toBe('')
  })
  it('a negative amount in the ledger stays a bare number', () => {
    const csv = buildSettlementSummaryCsv([{ ...st('1', 'a', 'b', '-note'), amount: -5 } as Settlement], (id) => id, asked).split('\n')[1]
    expect(csv).toContain(',-5,')
    expect(csv).toContain(",'-note")
  })
})

describe('rates and who pays whom', () => {
  it('names the rate and its date for a converted expense only', () => {
    const e = { id: 'e1', description: 'Dinner', amount: 5500, currency: 'JPY', fx_rate: 0.0052, fx_rate_date: '2027-01-05', base_currency_amount: 28.6, paid_by: 'a', payment_date: '2027-01-05', category: 'food', ai_parsed: false, splits: [], line_items: [], claims: [] } as unknown as ExpenseWithDetails
    const [header, row] = buildExpenseLedgerCsv([e], (id) => id, 'GBP').split('\n')
    expect(header).toContain('Base currency,Rate,Rate date,Split type')
    expect(row).toContain('28.6,GBP,0.0052,2027-01-05,equal')
    expect(buildExpenseLedgerCsv([{ ...e, currency: 'GBP', fx_rate: 1 }], (id) => id, 'GBP').split('\n')[1]).toContain('GBP,,,equal')
  })

  it('adds "Who pays whom" under the payments, and writes statuses in words', () => {
    const csv = buildSettlementSummaryCsv([st('1', 'a', 'b', '')], (id) => id, asked, undefined, [{ from: 'a', to: 'b', amount: 12.5, currency: 'GBP', permit: PERMIT }])
    expect(csv).toContain(',Received,')
    expect(csv.split('\n').slice(-4)).toEqual(['', 'Who pays whom', 'From,To,Amount,Currency', 'a,b,12.5,GBP'])
  })
})
