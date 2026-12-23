/** The figures "what others owe" shows in the trip's currency are the ledger's: claim by claim on a receipt, the total shared out on a plain split. */
import { describe, expect, it } from 'vitest'
import { checkReceiptSave, plainBases, type Snapshot } from './saveCheck'

describe("figures in the trip's currency, as the ledger will count them", () => {
  it('a three-way yen split: the total is converted and shared by largest remainder, not each share on its own', () => {
    const splits = [['a', 334], ['b', 333], ['c', 333]] as const
    const shown = plainBases({ total: 1000, splits: splits.map(([userId, minor]) => ({ userId, minor })), payer: 'a', currency: 'JPY', base: 'GBP', rate: 0.005 })!
    // £5.00 in all: each share converted alone would be 167 + 167 + 167.
    expect([...shown].sort()).toEqual([['a', 167], ['b', 167], ['c', 166]])
  })

  it('a receipt: each claim is converted on its own and then added', () => {
    const line = (id: string, n: number) => ({ id, line_number: n, name_original: id, quantity: 1, subtotal: 101, total_amount: 101 })
    const claim = (line_item_id: string) => ({ line_item_id, user_id: 'b', quantity_claimed: 1, amount_owed: 101, leftover_quantity: 0, leftover_amount: 0 })
    const now = {
      expense: { id: 'e', amount: 202, currency: 'JPY', paid_by: 'a', description: 'd', payment_date: '2026-03-02', category: 'food', vendor_name: null, participant_ids: null, fx_rate: 0.005, splits: [], line_items: [line('x', 1), line('y', 2)], claims: [claim('x'), claim('y')], updated_at: 't' },
      people: [{ user_id: 'a', active: true }, { user_id: 'b', active: true }],
      done: [],
      notThere: [],
    } as unknown as Snapshot
    const check = checkReceiptSave({
      opened: now,
      now,
      write: {
        header: { currency: 'JPY', paid_by: 'a', fx_rate: 0.01 },
        lines: ['x', 'y'].map((id) => ({ name_original: id, name_english: null, quantity: 1, unit_price: 101, subtotal: 101, tax_amount: 0, service_amount: 0, line_discount_amount: null, total_amount: 101, keepFromLineItemId: id })),
      },
      me: 'a',
      baseCurrency: 'GBP',
      confirmationEnabled: false,
      nameOf: (id) => id,
    })
    // 101 yen at 0.005 is 51p (50.5 rounded up), twice: £1.02, where 202 yen at once would be £1.01.
    expect(check.owed!.rows.map((r) => [r.was, r.now])).toEqual([['£1.02', '£2.02']])
  })
})
