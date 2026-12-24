/** Exponents 0, 2 and 3: an expense in each, on a trip in pounds or yen, converts to the trip's currency exactly and what is stored is what is shown. */
import { describe, expect, it } from 'vitest'
import { computeSplits } from '../../features/expenses/editor/computeSplits'
import { computeBalances } from '../../features/expenses/lib/balances'
import type { ExpenseWithDetails } from '../queries/useExpenses'
import { getCurrencyExponent } from './currencyExponent'
import { convertToBaseMinor, toMinorExact } from './ledger'
import { settleUnavailable } from './settleSupport'
import { validateForm } from '../../features/expenses/editor/expenseFormLogic'
import { emptyWizardDraft } from '../../features/expenses/editor/wizardState'

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
const stored = (n: number) => Math.round(n * 100) / 100 // numeric(10,2)

describe('an expense in a currency with 0, 2 or 3 decimal places', () => {
  it.each(['KWD', 'BHD', 'GBP', 'JPY'])('%s on a GBP and a JPY trip: converted exactly, shares as shown, sums to zero', (currency) => {
    const places = Math.min(getCurrencyExponent(currency), 2)
    const rate = { KWD: 2.61234, BHD: 2.1, GBP: 1, JPY: 0.0052 }[currency]!
    for (let seed = 1; seed <= 400; seed++) {
      const amount = (1 + ((seed * 7919) % 250000)) / 10 ** places
      const people = ids.slice(0, 2 + (seed % 6))
      for (const mode of ['equal', 'shares', 'percentage'] as const) {
        const splits = computeSplits({ mode, amountMajor: amount, currency, participantIds: people, entries: people.map((userId, i) => ({ userId, value: mode === 'shares' ? String(1 + (i % 3) / 2) : String(100 / people.length) })) })
        // what the screen states is what the column can hold, and it adds up to the expense
        for (const s of splits) expect(stored(s.amountMajor)).toBe(s.amountMajor)
        expect(splits.reduce((sum, s) => sum + Math.round(s.amountMajor * 100), 0)).toBe(Math.round(amount * 100))
        for (const base of ['GBP', 'JPY']) {
          const fx = currency === base ? null : base === 'JPY' ? rate * 190 : rate
          const expense = { id: 'x', trip_id: 't', paid_by: 'a', amount: stored(amount), currency, fx_rate: fx, ai_parsed: false, status: null, line_items: [], claims: [], splits: splits.filter((s) => s.amountMajor > 0).map((s) => ({ user_id: s.userId, amount: s.amountMajor })) } as unknown as ExpenseWithDetails
          const { balances } = computeBalances([expense], [], people, base)
          expect(balances.reduce((sum, b) => sum + b.netBalanceMinor, 0)).toBe(0)
          const total = convertToBaseMinor(toMinorExact(stored(amount), currency), currency, base, fx ?? 1)
          expect(balances.reduce((sum, b) => sum + b.totalOwedMinor, 0)).toBe(total)
        }
      }
    }
  })

  it('settling up is offered for every currency the database can hold, and refused in words for the rest', () => {
    expect([settleUnavailable('GBP'), settleUnavailable('JPY')]).toEqual([null, null])
    for (const c of ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']) expect(settleUnavailable(c)).toBe(`Settling up isn't available for trips in ${c} yet.`)
  })
})

describe('typing a custom split in dinars', () => {
  const draft = (a: string, b: string) => ({ ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'a', allParticipantIds: ['a', 'b'] }), currency: 'KWD', amount: '10', description: 'x', splitMode: 'custom' as const, splitEntries: [{ userId: 'a', value: a }, { userId: 'b', value: b }] })
  it('refuses a third decimal, which the database would round, and takes two', () => {
    expect(validateForm(draft('3.334', '6.666'), { title: true, amount: true }).errors.split).toBe('KWD amounts can be saved with at most 2 decimal places.')
    expect(validateForm(draft('3.33', '6.67'), { title: true, amount: true }).canSubmit).toBe(true)
  })
})

describe('a dinar expense on a pound trip', () => {
  // expenses.amount is numeric(10,2): 1.234 would be kept as 1.23, so the form says so rather than let the figure change (full three-decimal support is later work)
  const draft = (amount: string) => ({ ...emptyWizardDraft({ today: '2026-03-01', baseCurrency: 'GBP', currentUserId: 'a', allParticipantIds: ['a', 'b'] }), currency: 'KWD', amount, description: 'x' })
  it('is taken with up to two places and refused in words with a third', () => {
    expect(validateForm(draft('1.234'), { title: true, amount: true }).errors.amount).toBe('KWD amounts can be saved with at most 2 decimal places.')
    for (const amount of ['1.230', '1.23', '7']) expect(validateForm(draft(amount), { title: true, amount: true }).canSubmit, amount).toBe(true)
  })
})
