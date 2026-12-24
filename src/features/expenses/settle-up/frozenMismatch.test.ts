// "Without this payment…" is checked against the list that was FROZEN, whichever way it was made. Unfrozen, against fewest payments.
import { describe, it, expect } from 'vitest'
import { buildSnapshot, computeRemainingSuggestions, mismatchesNow, type SettleUpPerson } from './settleUpLogic'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

const people: SettleUpPerson[] = ['olive', 'gina', 'pat'].map((id) => ({ userId: id, name: id }))
const paid = (id: string, by: string, forWhom: string, amount: number) =>
  ({
    id, trip_id: 't', paid_by: by, amount, currency: 'GBP', base_currency_amount: amount, fx_rate: 1, ai_parsed: false, status: null,
    splits: [{ user_id: forWhom, amount, base_currency_amount: amount }], line_items: [], claims: [], allocation_link: null,
  }) as unknown as ExpenseWithDetails
// Olive paid 30 for Gina and 15 for Pat; Gina paid 20 for Pat. Fewest: Pat pays Olive 35, Gina pays Olive 10.
const expenses = [paid('a', 'olive', 'gina', 30), paid('b', 'olive', 'pat', 15), paid('c', 'gina', 'pat', 20)]
const waiting = (from: string, to: string, amount: number) =>
  ({ id: `s-${from}-${to}-${amount}`, trip_id: 't', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: '2026-08-02T00:00:00Z' }) as unknown as Settlement

const frozen = (fewest: boolean, before: Settlement[] = []) => buildSnapshot(computeRemainingSuggestions(expenses, before, people, 'GBP', fewest), people, new Map(), 'GBP', fewest)
const check = (settlements: Settlement[], snapshot: unknown) => [...mismatchesNow({ expenses, settlements, people, baseCurrency: 'GBP', snapshot }).values()]

describe('a payment waiting to be confirmed, against the frozen list', () => {
  it.each([true, false])('frozen with fewest payments = %s: every listed payment, marked paid, is no mismatch', (fewest) => {
    const snapshot = frozen(fewest)
    expect(snapshot.transactions.length).toBe(fewest ? 2 : 3)
    for (const t of snapshot.transactions) expect(check([waiting(t.from, t.to, t.amount)], snapshot), `${t.from} to ${t.to}`).toEqual([])
  })

  it('frozen with everyone paying back: a different amount is checked against that list, not the fewest one', () => {
    expect(check([waiting('pat', 'gina', 12)], frozen(false))).toEqual([20])
  })

  it('a payment sent before the freeze is not in the frozen rows and is still checked by the same method', () => {
    const before = [waiting('pat', 'gina', 20)]
    expect(check(before, frozen(false, before))).toEqual([])
    expect(check(before, frozen(true, before))).toEqual([0])
  })

  it('a snapshot that does not say how it was made: a listed payment is still no mismatch', () => {
    const { fewest: _fewest, ...old } = frozen(false)
    expect(check([waiting('pat', 'gina', 20)], old)).toEqual([])
  })

  it('unfrozen: against fewest payments', () => {
    expect(check([waiting('pat', 'gina', 20)], null)).toEqual([0])
    expect(check([waiting('pat', 'olive', 35)], null)).toEqual([])
  })
})
