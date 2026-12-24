import { analyseReceiptClaims } from './balances'
import { describe, expect, it } from 'vitest'
import { askMessage, expenseParts, partText, rateLine, splitWords } from './expenseParts'
import { searchExpenses } from '../expenses-tab/ExpenseFilters'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

const expense = (over: object = {}) =>
  ({
    id: 'e', description: 'Goggles bulk order', vendor_name: 'Café Ski', amount: 189, currency: 'GBP', fx_rate: null, base_currency_amount: null, rate_source: null,
    paid_by: 'elif', payment_date: '2027-01-06', status: null, ai_parsed: false, line_items: [], claims: [],
    splits: Array.from({ length: 8 }, (_, i) => ({ user_id: `u${i}`, amount: i < 4 ? 23.63 : 23.62, split_type: 'equal' })),
    ...over,
  }) as unknown as ExpenseWithDetails

describe('expense parts', () => {
  it('says my part and how it is shared', () => {
    const { parts } = expenseParts(expense(), 'GBP')
    expect(partText(parts[0], 'GBP', 'GBP')).toBe('£23.63')
    expect(splitWords(expense())).toBe('Split equally between 8 people')
  })

  it('gives foreign money with the pound figure and the stored rate', () => {
    const yen = expense({ currency: 'JPY', amount: 8800, fx_rate: 0.0052, base_currency_amount: 45.76, splits: [{ user_id: 'u0', amount: 5500, split_type: 'custom' }, { user_id: 'u1', amount: 3300, split_type: 'custom' }] })
    expect(partText(expenseParts(yen, 'GBP').parts[0], 'JPY', 'GBP')).toBe('¥5,500 (£28.60)')
    expect(rateLine(yen, 'GBP')).toBe('≈£45.76 at 1 JPY = 0.0052 GBP')
    expect(splitWords(yen)).toBe("Each person's own amount")
  })

  it('counts what nobody has picked apart from what is on no item', () => {
    const receipt = expense({
      ai_parsed: true, status: 'unallocated', amount: 100, line_items: [{ id: 'l', quantity: 1, total_amount: 95 }],
      claims: [{ line_item_id: 'l', user_id: 'u0', quantity_claimed: 0.3, amount_owed: 30 }, { line_item_id: 'l', user_id: 'u0', quantity_claimed: 0.1, amount_owed: 10 }], splits: [],
    })
    expect(expenseParts(receipt, 'GBP')).toEqual({ parts: [{ userId: 'u0', ownMinor: 4000, baseMinor: 4000 }], notPickedMinor: 5500, onNoItemMinor: 500 })
    // Settle up's notice and the freeze gate work it out from the ledger's side: the same figure.
    expect(analyseReceiptClaims(receipt, 'GBP')!.unclaimedOwnMinor).toBe(5500)
    expect(splitWords(receipt)).toBe('By what each person had')
  })

  it('writes the question', () => {
    expect(askMessage({ to: 'Elif', expense: expense(), myPart: '£23.63', link: 'https://example.test/t/money?expense=e' })).toBe(
      'Hi Elif, can you check "Goggles bulk order" (£189.00, 6 Jan)? My part is £23.63. https://example.test/t/money?expense=e'
    )
  })

  it('finds by title, shop or payer, ignoring case and accents', () => {
    const list = [expense()]
    const name = () => 'Elif Yıldız'
    for (const q of ['GOG', 'cafe', 'yildiz', '']) expect(searchExpenses(list, q, name)).toHaveLength(1)
    expect(searchExpenses(list, 'sushi', name)).toHaveLength(0)
  })
})
