/** Today, Plan and the trip page: the changes of fix round 2 that need a whole page. */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'
import type { Db } from '../support/fixtures'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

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

// 142 section 6.1 row 12: the heading and the organiser's to-do rows are the badge's number, on the screens where readers saw two.
// 163 (sign-in ended) now goes to the sign-in page when nothing is typed, so it has no badge to read.
for (const nn of [152, 255, 258, 260]) {
  test(`one number on screen ${nn}: "Your to-dos" and the organiser's rows make the badge`, async ({ page, mock }) => {
    const screen = SCREENS.find((s) => s.nn === nn)!
    await openScreen(page, mock, screen)
    const tab = page.locator('nav, aside').getByRole('button', { name: /^Today/ }).filter({ visible: true }).first()
    await expect(tab).toHaveAttribute('aria-label', /, \d+ to-dos?/)
    const badge = Number((await tab.getAttribute('aria-label'))!.match(/, (\d+) to-dos?/)![1])
    const main = page.locator('#root main')
    const count = async () => {
      const heading = main.getByRole('heading', { name: /^Your to-dos/ })
      const yours = (await heading.count()) ? Number((await heading.first().textContent())!.match(/\d+/)?.[0] ?? 0) : 0
      const organising = main.getByRole('region', { name: 'Organising' })
      const jobs = (await organising.count()) ? await organising.getByRole('button', { name: /^(Decide|Book|Invite|Ask the group|Freeze|Close answers|Tie|A place is free)/ }).count() : 0
      const card = main.locator('[data-testid="where-you-stand"][data-next="organiser"]')
      return yours + jobs + (await card.count())
    }
    await expect.poll(count).toBe(badge)
  })
}

test('a stay is on its first day once: the check-in time is on its row, which opens the check-in (142 U13)', async ({ page, mock }) => {
  const p = await sessionPage(page, mock, P.priya, 'before')
  await p.goto(`${J}/plan`)
  await lens(p, /^Days/)
  const stay = p.locator('main [data-row]').filter({ hasText: 'Villa Shirakaba, 7 nights' })
  await expect(stay).toContainText('16:00')
  await expect(p.locator('main').getByText('Check in at Villa Shirakaba')).toHaveCount(0)
  await stay.getByRole('button').first().click()
  await expect(p.getByRole('dialog', { name: 'Check in at Villa Shirakaba' })).toBeVisible()
})
