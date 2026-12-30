/** Today holds still while it loads, and its first card never says nothing needs you over a to-do that is listed. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'
import { SUPABASE_URL } from '../support/env'

/** Every read answers after its own wait, so the parts of the page arrive one at a time. */
async function slowReads(page: Page) {
  await page.context().route(`${SUPABASE_URL}/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!
    const wait = 100 + ([...name].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 997, 1) % 10) * 120
    await new Promise((r) => setTimeout(r, wait))
    await route.fallback()
  })
}

/** The browser's own measure of layout shift (0 = nothing that was on the screen moved). Chromium only. */
async function watchShifts(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __shift: number }
    w.__shift = 0
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as Array<{ value: number }>) w.__shift += e.value
    }).observe({ type: 'layout-shift', buffered: true })
  })
}

const CASES: ReadonlyArray<[string, 'participant' | 'organiser', string, ((page: Page, mock: MockBackend) => Promise<void>)?]> = [
  ['somebody going', 'participant', ID.tripPlan],
  ['an organiser', 'organiser', ID.tripPlan],
  ['during the trip', 'participant', ID.tripPlan, duringTrip],
  ['a finished trip', 'participant', ID.tripDone],
]

for (const [name, who, trip, before] of CASES) {
  test(`Today does not move while it loads: ${name}`, async ({ page, mock, browserName }, info) => {
    test.skip(browserName !== 'chromium' || info.project.name === 'webkit-iphone', 'layout-shift is measured by Chromium only')
    await before?.(page, mock)
    await slowReads(page)
    await watchShifts(page)
    await signIn(page, mock, who)
    await page.goto(`/${trip}`)
    await expect(page.getByTestId('trip-top')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('today-loading')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { __shift: number }).__shift)).toBeLessThan(0.01)
  })
}

test('the only open to-do is one for everyone: the first card does not say nothing needs you', async ({ page, mock }) => {
  const passports = mock.db.trip_actions[0]
  Object.assign(mock.db, { planning_sections: [], options: [], option_votes: [], trip_checklists: [], expenses: [], expense_splits: [], expense_line_items: [], expense_allocation_links: [] })
  mock.db.trip_actions = [Object.assign(passports, { trip_id: ID.tripPlan, assigned_to: null, who_mode: 'everyone', due_date: day(200), completed_at: null, section_id: null })]
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { status: 'confirming_participants', start_date: day(400), end_date: day(407) })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  const card = page.getByTestId('where-you-stand')
  await expect(page.getByRole('region', { name: 'Your to-dos' })).toBeVisible()
  await expect(card).toContainText('Nothing is late.')
  await expect(card).toContainText('Your to-do is below.')
  await expect(page.getByText('Nothing needs you right now.')).toHaveCount(0)
})
