/**
 * What a person has on the bookings made so far, for the person who is about to drop out. Only bookings that have an expense can be put against a
 * person: the share is that expense's own split (the ledger's rule). Sharing one expense, two bookings make one line.
 */
import { expenseLedgerLines } from '../../expenses/lib/balances'
import { formatMoneyMinor } from '../../expenses/lib/formatMoney'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

export interface BookingForShare {
  title: string
  expense_id: string | null
  status?: string | null
}

/** "Booked for you so far: villa £620.00, coach £96.00." or null when no booking has a share of theirs on it. */
export function bookedForLine(userId: string, bookings: ReadonlyArray<BookingForShare>, expenses: ReadonlyArray<ExpenseWithDetails>, baseCurrency: string): string | null {
  const byExpense = new Map<string, string[]>()
  for (const b of bookings) {
    if (!b.expense_id || b.status === 'cancelled') continue
    byExpense.set(b.expense_id, [...(byExpense.get(b.expense_id) ?? []), b.title.trim()])
  }
  const parts: string[] = []
  for (const e of expenses) {
    const titles = byExpense.get(e.id)
    if (!titles) continue
    const share = expenseLedgerLines(e, baseCurrency)?.owed.get(userId) ?? 0
    if (share > 0) parts.push(`${titles.sort().join(' and ')} ${formatMoneyMinor(share, baseCurrency)}`)
  }
  return parts.length ? `Booked for you so far: ${parts.join(', ')}.` : null
}
