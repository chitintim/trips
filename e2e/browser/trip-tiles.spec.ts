/** "What you paid and owe": the category ring and its legend are drawn in the trip colours, one fixed colour for each category. */
import { test, expect, signIn, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const CATEGORIES = ['accommodation', 'transport', 'food', 'activities', 'equipment', 'other']

/** One expense of each category, each shared by the viewer. */
function spendInEveryCategory(mock: MockBackend) {
  const dinner = mock.db.expenses.find((e) => e.id === ID.expDinner)!
  const splits = mock.db.expense_splits.filter((s) => s.expense_id === ID.expDinner)
  mock.db.expenses = mock.db.expenses.filter((e) => e.trip_id !== ID.tripPlan)
  CATEGORIES.forEach((category, i) => {
    const id = `${String(dinner.id).slice(0, -3)}9${i}0`
    mock.db.expenses.push({ ...dinner, id, category, description: category })
    mock.db.expense_splits.push(...splits.map((s, j) => ({ ...s, id: `${id}-${j}`, expense_id: id })))
  })
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`six segments in six colours, each matching its legend dot, ${colorScheme}`, async ({ page, mock }) => {
    await page.emulateMedia({ colorScheme })
    await signIn(page, mock)
    spendInEveryCategory(mock)
    await page.goto(`/${ID.tripPlan}?tab=my-spending`)
    const ring = page.getByRole('img', { name: 'Spending by category' })
    await expect(ring).toBeVisible()
    const strokes = await ring.locator('[data-category]').evaluateAll((els) => els.map((el) => [el.getAttribute('data-category'), getComputedStyle(el).stroke]))
    const dots = await page.locator('[data-category-dot]').evaluateAll((els) => els.map((el) => [el.getAttribute('data-category-dot'), getComputedStyle(el).backgroundColor]))
    expect(strokes.map(([c]) => c)).toEqual(CATEGORIES)
    expect(strokes.map(([, colour]) => colour)).not.toContain('none')
    expect(new Set(strokes.map(([, colour]) => colour)).size).toBe(CATEGORIES.length)
    expect(dots).toEqual(strokes)
    if (colorScheme === 'dark') {
      // Each segment at least 3:1 against a sheet.
      const sheet = await page.evaluate(() => {
        const el = document.createElement('div')
        el.style.backgroundColor = 'var(--surface-sheet)'
        document.body.append(el)
        const colour = getComputedStyle(el).backgroundColor
        el.remove()
        return colour
      })
      const light = (rgb: string) => {
        const [r, g, b] = rgb.match(/[\d.]+/g)!.slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      for (const [category, colour] of strokes) {
        const [hi, lo] = [light(colour!), light(sheet)].sort((a, b) => b - a)
        expect((hi + 0.05) / (lo + 0.05), category!).toBeGreaterThanOrEqual(3)
      }
    }
  })
}
