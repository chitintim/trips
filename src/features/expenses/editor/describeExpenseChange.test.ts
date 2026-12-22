import { describe, expect, it } from 'vitest'
import { describeExpenseChange, lastEditLine } from './describeExpenseChange'
import type { ExpenseHistoryRow } from '../../../lib/queries/useExpenseUndo'

const names: Record<string, string> = { u1: 'Sam', u2: 'Alex' }
const ctx = { nameOf: (id: string) => names[id] ?? 'someone', currency: 'GBP', tripZone: 'Europe/London' }
const row = (over: Partial<ExpenseHistoryRow>): ExpenseHistoryRow => ({
  id: 'h1', expense_id: 'e1', trip_id: 't1', actor: 'u1', action: 'update', before: null, after: null, at: '2026-12-03T17:04:00Z', ...over,
})

describe('describeExpenseChange', () => {
  it('turns an amount change into money in the expense currency, on the trip clock', () => {
    const d = describeExpenseChange(row({ before: { amount: 30 }, after: { amount: 32.5, base_currency_amount: 32.5, updated_at: 'x' } }), ctx)
    expect(d.headline).toBe('Sam edited this')
    expect(d.when).toBe('3 Dec 2026, 17:04')
    expect(d.lines).toEqual([{ label: 'Amount', from: '£30.00', to: '£32.50' }])
  })
  it('uses the new currency for the amount when it changed together', () => {
    const d = describeExpenseChange(row({ before: { amount: 100, currency: 'EUR' }, after: { amount: 100, currency: 'JPY' } }), ctx)
    expect(d.lines.find((l) => l.label === 'Currency')).toEqual({ label: 'Currency', from: 'EUR', to: 'JPY' })
  })
  it('names people instead of showing ids', () => {
    const d = describeExpenseChange(row({ before: { paid_by: 'u1', participant_ids: ['u1'] }, after: { paid_by: 'u2', participant_ids: ['u1', 'u2'] } }), ctx)
    expect(d.lines).toEqual([
      { label: 'Who paid', from: 'Sam', to: 'Alex' },
      { label: 'Who it is shared with', from: 'Sam', to: 'Sam, Alex' },
    ])
  })
  it('shows a changed split in words', () => {
    const d = describeExpenseChange(
      row({ before: { splits: [{ user_id: 'u1', amount: 15 }, { user_id: 'u2', amount: 15 }] }, after: { splits: [{ user_id: 'u1', amount: 20 }, { user_id: 'u2', amount: 10 }] } }),
      ctx
    )
    expect(d.lines).toEqual([{ label: 'Who owes what', from: 'Sam £15.00, Alex £15.00', to: 'Sam £20.00, Alex £10.00' }])
  })
  it('never shows bookkeeping columns, and tolerates an unknown actor', () => {
    const d = describeExpenseChange(row({ actor: null, before: { fx_rate_date: 'a', rate_source: 'b' }, after: { fx_rate_date: 'c', rate_source: 'd' } }), ctx)
    expect(d.lines).toEqual([])
    expect(d.headline).toBe('Someone edited this')
  })
  it('create and delete rows have their own headline and no lines', () => {
    expect(describeExpenseChange(row({ action: 'create', after: { amount: 5 } }), ctx)).toMatchObject({ headline: 'Sam added this', lines: [] })
    expect(describeExpenseChange(row({ action: 'delete', before: { amount: 5 } }), ctx)).toMatchObject({ headline: 'Sam deleted this', lines: [] })
  })
  it('a missing value reads as null so the screen can say "nothing"', () => {
    const d = describeExpenseChange(row({ before: { vendor_name: null }, after: { vendor_name: 'Trattoria' } }), ctx)
    expect(d.lines).toEqual([{ label: 'Where', from: null, to: 'Trattoria' }])
  })
})

describe('lastEditLine', () => {
  it('is the most recent real edit, "Edited by Sam on 3 Dec 2026, 17:04"', () => {
    const rows = [row({ id: 'a', action: 'create' }), row({ id: 'b', before: { amount: 1 }, after: { amount: 2 }, actor: 'u2', at: '2026-12-04T09:00:00Z' }), row({ id: 'c', before: { amount: 2 }, after: { amount: 3 }, at: '2026-12-05T10:30:00Z' })]
    expect(lastEditLine(rows, ctx)).toBe('Edited by Sam on 5 Dec 2026, 10:30')
  })
  it('is null for an expense nobody has edited (or only bookkeeping moved)', () => {
    expect(lastEditLine([row({ action: 'create' })], ctx)).toBeNull()
    expect(lastEditLine([row({ before: { updated_at: 'a' }, after: { updated_at: 'b' } })], ctx)).toBeNull()
  })
})
