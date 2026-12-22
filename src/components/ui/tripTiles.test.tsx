/** @vitest-environment happy-dom */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CategoryDonutChart } from '../../features/expenses/my-spending/CategoryDonutChart'
import type { CategoryBreakdownEntry } from '../../features/expenses/my-spending/personalAnalytics'
import { ALL_CATEGORIES } from '../../features/expenses/lib/categoryStyle'
import type { ExpenseCategory } from '../../features/expenses/types'
import { tripHue, tripHueStyle } from '../../lib/tripColour'
import { DateTile } from './DateTile'

afterEach(cleanup)

const entry = (category: ExpenseCategory, mine = 10): CategoryBreakdownEntry => ({
  category,
  myTotalMajor: mine,
  tripTotalMajor: 20,
  percentOfMyTotal: 0,
  diffFromTripAveragePercent: 0,
})

/** category -> [segment's stroke, legend dot's colour] */
function colours(categories: ExpenseCategory[]) {
  const { container } = render(<CategoryDonutChart entries={categories.map((c) => entry(c))} currency="GBP" />)
  const found = Object.fromEntries(
    categories.map((c) => [
      c,
      [
        container.querySelector<SVGElement>(`[data-category="${c}"]`)!.style.stroke,
        container.querySelector<HTMLElement>(`[data-category-dot="${c}"]`)!.style.backgroundColor,
      ],
    ])
  )
  cleanup()
  return found
}

const dashes = (entries: CategoryBreakdownEntry[]) => {
  const { container } = render(<CategoryDonutChart entries={entries} currency="GBP" />)
  const found = [...container.querySelectorAll('[data-category]')].map((c) => Number(c.getAttribute('stroke-dasharray')!.split(' ')[0]))
  cleanup()
  return found
}

describe('the category ring', () => {
  const all = colours(ALL_CATEGORIES)

  it('gives every category a colour of its own, the same on the segment and its dot', () => {
    for (const [segment, dot] of Object.values(all)) {
      expect(segment).toMatch(/^var\(--trip-[1-6]\)$/)
      expect(dot).toBe(segment)
    }
    expect(new Set(Object.values(all).map(([segment]) => segment)).size).toBe(ALL_CATEGORIES.length)
    expect(all.food).toEqual(['var(--trip-3)', 'var(--trip-3)'])
  })

  it('keeps a category its colour whatever the order and whatever else is there', () => {
    expect(colours(['food']).food).toEqual(all.food)
    expect(colours(['other', 'food', 'transport'])).toEqual({ other: all.other, food: all.food, transport: all.transport })
  })

  it('leaves a gap of 1 between segments that touch, and none in a ring of one', () => {
    const circle = 2 * Math.PI * 45
    const [a, b] = dashes([entry('food'), entry('transport')])
    expect(a).toBeCloseTo(circle / 2 - 1)
    expect(b).toBeCloseTo(circle / 2 - 1)
    expect(dashes([entry('food')])[0]).toBeCloseTo(circle)
    // Nothing spent by me in a category: nothing drawn for it.
    expect(dashes([entry('food'), entry('transport', 0)])).toEqual([circle, 0])
  })
})

describe('trip tiles', () => {
  it('always gives the same trip the same number, and two numbers are two tiles', () => {
    const first = 'trip-a'
    const other = Array.from({ length: 20 }, (_, i) => `trip-${i}`).find((id) => tripHue(id) !== tripHue(first))!
    expect(tripHueStyle(first)).toEqual({ '--trip-tile': `var(--trip-${tripHue(first)})` })
    const { container } = render(
      <>
        <DateTile seed={first} date="2027-01-24" />
        <DateTile seed={other} date="2027-01-24" />
        <DateTile seed={first} date="2027-02-01" />
      </>
    )
    const tiles = [...container.querySelectorAll<HTMLElement>('[data-trip-hue]')].map((t) => t.style.getPropertyValue('--trip-tile'))
    expect(tiles[0]).not.toBe(tiles[1])
    expect(tiles[0]).toBe(tiles[2])
  })
})
