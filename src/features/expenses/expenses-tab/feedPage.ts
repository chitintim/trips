import type { MoneyFeedDayGroup } from '../lib/settlementFeed'

/** The newest days holding `limit` expenses, and whether anything (an expense, a day, a day's payments) was left for "Show earlier". */
export function pageFeed(grouped: MoneyFeedDayGroup[], limit: number): { shown: MoneyFeedDayGroup[]; more: boolean } {
  let left = limit
  let more = false
  const shown: MoneyFeedDayGroup[] = []
  for (const day of grouped) {
    if (left <= 0) {
      more = true
      break
    }
    const expenses = day.expenses.slice(0, left)
    left -= expenses.length
    // A day cut short keeps its payments for the next page.
    const cut = expenses.length < day.expenses.length
    more ||= cut
    shown.push({ date: day.date, expenses, settlements: cut ? [] : day.settlements })
  }
  return { shown, more }
}
