/** Today, Plan and the trip page: the changes of fix round 2 that need a whole page. */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'
import type { Db } from '../support/fixtures'

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' })

const J = `/${D.japow}`
const lens = (page: Page, name: RegExp) => page.locator('[data-plan-lens-bar]').getByText(name).click()

const undecided = (db: Db) => {
  db.trips.find((t) => t.id === D.japow)!.chase_settings = { dates_pending: true }
}

test('dates not decided: no date, no countdown and no "set off" on Today, Plan, Money or People', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before', undecided)
  await p.goto(J)
  const top = p.getByTestId('trip-top')
  await expect(top).toContainText('Dates not decided yet')
  await expect(top).not.toContainText(/Jan|days to go|set off|arrive/)
  for (const space of ['plan', 'money', 'people']) {
    await p.goto(`${J}/${space}`)
    await expect(p.locator('header').getByText('Dates not decided yet')).toBeVisible()
    await expect(p.locator('header')).not.toContainText(/days to go|starts today/)
  }
  await p.goto(`${J}/plan`)
  await lens(p, /^Days/)
  await expect(p.locator('main h2').first()).toBeVisible()
  await expect(p.locator('main')).not.toContainText(/Day \d|Before the trip|After the trip|nothing planned/i)
})
