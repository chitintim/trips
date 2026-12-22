import type { IconName } from '../../../components/ui'
import { countOf } from '../../../lib/plural'
import { formatMoneyMinor } from '../../../lib/money'
import { expenseLedgerLines } from '../../expenses/lib/balances'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'

/**
 * "Trip in numbers" computation for the retrospective (plan §15). Pure —
 * takes fetched expenses and returns totals in the trip base currency,
 * computed in integer minor units via the money module (never float
 * arithmetic on money).
 *
 * Every expense is converted by the ONE ledger rule (expenseLedgerLines in
 * balances.ts: exact conversion at the expense's fx_rate), so the recap total
 * is the Money total to the penny. An expense with no rate is left out and
 * counted in `skippedCount` (the panel says so), never shown as 0.
 */

export interface CategoryTotal {
  category: string
  amountMinor: number
}

export interface PersonTotal {
  userId: string
  amountMinor: number
}

export interface DayTotal {
  /** YYYY-MM-DD */
  date: string
  amountMinor: number
}

export interface Superlatives {
  mostExpensiveMeal: { description: string; amountMinor: number } | null
  cheapestDay: DayTotal | null
  biggestSpendDay: DayTotal | null
  biggestPayer: PersonTotal | null
}

export interface TripStats {
  baseCurrency: string
  totalMinor: number
  expenseCount: number
  byCategory: CategoryTotal[]
  byPerson: PersonTotal[]
  byDay: DayTotal[]
  superlatives: Superlatives
  /** Expenses that couldn't be converted to base currency and were excluded. */
  skippedCount: number
}

/** Base-currency minor units for one expense, or null when unconvertible. */
export function expenseBaseMinor(expense: ExpenseWithDetails, baseCurrency: string): number | null {
  return expenseLedgerLines(expense, baseCurrency)?.totalBaseMinor ?? null
}

export function computeTripStats(expenses: ExpenseWithDetails[], baseCurrency: string): TripStats {
  let totalMinor = 0
  let skippedCount = 0
  const byCategory = new Map<string, number>()
  const byPerson = new Map<string, number>()
  const byDay = new Map<string, number>()
  let mostExpensiveMeal: Superlatives['mostExpensiveMeal'] = null

  for (const expense of expenses) {
    const minor = expenseBaseMinor(expense, baseCurrency)
    if (minor == null) {
      skippedCount++
      continue
    }
    totalMinor += minor
    byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + minor)
    byPerson.set(expense.paid_by, (byPerson.get(expense.paid_by) ?? 0) + minor)
    const day = expense.payment_date?.slice(0, 10)
    if (day) byDay.set(day, (byDay.get(day) ?? 0) + minor)

    if (expense.category === 'food' && minor > 0 && (!mostExpensiveMeal || minor > mostExpensiveMeal.amountMinor)) {
      mostExpensiveMeal = { description: expense.description, amountMinor: minor }
    }
  }

  const categoryTotals: CategoryTotal[] = [...byCategory.entries()]
    .map(([category, amountMinor]) => ({ category, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor)
  const personTotals: PersonTotal[] = [...byPerson.entries()]
    .map(([userId, amountMinor]) => ({ userId, amountMinor }))
    .sort((a, b) => b.amountMinor - a.amountMinor)
  const dayTotals: DayTotal[] = [...byDay.entries()]
    .map(([date, amountMinor]) => ({ date, amountMinor }))
    .sort((a, b) => a.date.localeCompare(b.date))

  const spendingDays = dayTotals.filter((d) => d.amountMinor > 0)
  const cheapestDay = spendingDays.length > 0 ? spendingDays.reduce((min, d) => (d.amountMinor < min.amountMinor ? d : min)) : null
  const biggestSpendDay = spendingDays.length > 0 ? spendingDays.reduce((max, d) => (d.amountMinor > max.amountMinor ? d : max)) : null

  return {
    baseCurrency,
    totalMinor,
    expenseCount: expenses.length - skippedCount,
    byCategory: categoryTotals,
    byPerson: personTotals,
    byDay: dayTotals,
    superlatives: {
      mostExpensiveMeal,
      cheapestDay,
      biggestSpendDay,
      biggestPayer: personTotals[0] ?? null,
    },
    skippedCount,
  }
}

/** Display a minor-unit amount in base currency, e.g. 123456 -> "£1,234.56" (the shared ledger formatter). */
export function formatMinor(amountMinor: number, currency: string): string {
  return formatMoneyMinor(amountMinor, currency)
}

const CATEGORY_META: Record<string, { icon: IconName; label: string }> = {
  accommodation: { icon: 'home', label: 'Accommodation' },
  transport: { icon: 'train', label: 'Transport' },
  food: { icon: 'food', label: 'Food & drink' },
  activities: { icon: 'ticket', label: 'Activities' },
  equipment: { icon: 'bring', label: 'Equipment' },
  other: { icon: 'package', label: 'Other' },
}

export function categoryMeta(category: string): { icon: IconName; label: string } {
  return CATEGORY_META[category] ?? { icon: 'package', label: category }
}

/** Plain-text shareable summary (the "copy summary text" button). */
export function buildSummaryText(
  tripName: string,
  stats: TripStats,
  namesById: Map<string, string>
): string {
  const lines: string[] = [`${tripName} — trip in numbers`, '']
  lines.push(`Total spent: ${formatMinor(stats.totalMinor, stats.baseCurrency)} across ${countOf(stats.expenseCount, 'expense')}`)
  if (stats.byCategory.length > 0) {
    lines.push('')
    lines.push('By category:')
    for (const c of stats.byCategory) {
      const meta = categoryMeta(c.category)
      lines.push(`  ${meta.label}: ${formatMinor(c.amountMinor, stats.baseCurrency)}`)
    }
  }
  const s = stats.superlatives
  const superlativeLines = [
    s.biggestPayer
      ? `Biggest payer: ${namesById.get(s.biggestPayer.userId) ?? 'Someone'} (${formatMinor(s.biggestPayer.amountMinor, stats.baseCurrency)})`
      : null,
    s.mostExpensiveMeal
      ? `Most expensive meal: "${s.mostExpensiveMeal.description}" (${formatMinor(s.mostExpensiveMeal.amountMinor, stats.baseCurrency)})`
      : null,
    s.cheapestDay ? `Cheapest day: ${s.cheapestDay.date} (${formatMinor(s.cheapestDay.amountMinor, stats.baseCurrency)})` : null,
    s.biggestSpendDay
      ? `Biggest day: ${s.biggestSpendDay.date} (${formatMinor(s.biggestSpendDay.amountMinor, stats.baseCurrency)})`
      : null,
  ].filter(Boolean) as string[]
  if (superlativeLines.length > 0) {
    lines.push('')
    lines.push(...superlativeLines)
  }
  return lines.join('\n')
}
