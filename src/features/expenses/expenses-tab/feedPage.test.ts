import { describe, expect, it } from 'vitest'
import { pageFeed } from './feedPage'
import type { MoneyFeedDayGroup } from '../lib/settlementFeed'

const day = (date: string, expenses: number, payments = 0) => ({ date, expenses: Array(expenses).fill({}), settlements: Array(payments).fill({}) }) as unknown as MoneyFeedDayGroup
const counts = (groups: MoneyFeedDayGroup[]) => groups.map((d) => [d.expenses.length, d.settlements.length])

describe('"Show earlier"', () => {
  it.each([
    ['everything fits', [day('b', 2, 1), day('a', 0, 1)], [[2, 1], [0, 1]], false],
    ['the page ends exactly before a day holding only a payment', [day('b', 20), day('a', 0, 1)], [[20, 0]], true],
    ['the page ends exactly before a day of expenses', [day('b', 20), day('a', 1)], [[20, 0]], true],
    ['a day cut short keeps its payments back', [day('a', 21, 2)], [[20, 0]], true],
    ['exactly twenty', [day('a', 20, 2)], [[20, 2]], false],
  ])('%s', (_name, grouped, shown, more) => {
    const page = pageFeed(grouped, 20)
    expect(counts(page.shown)).toEqual(shown)
    expect(page.more).toBe(more)
  })

  it('the next page reaches the payment', () => {
    expect(counts(pageFeed([day('b', 20), day('a', 0, 1)], 40).shown)).toEqual([[20, 0], [0, 1]])
  })
})
