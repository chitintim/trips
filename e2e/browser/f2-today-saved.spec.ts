/**
 * The saved copy (review 143 item 10): with data on the page and a refresh that fails, every page keeps the data. An error is shown only where there is
 * nothing to show.
 */
import type { Page } from '@playwright/test'
import { test, expect, sessionPage } from './w-today-helpers'
import { D, P } from '../support/fixtures/design/db'
import type { MockBackend } from '../support/mock'

test.use({ viewport: { width: 390, height: 844 }, locale: 'en-GB', timezoneId: 'Europe/London' })

const J = `/${D.japow}`

/** What coming back to the page does: everything is read again. */
const wake = (page: Page) =>
  page.evaluate(() => {
    window.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
  })

/** Every read of the database fails from now on; then time passes, the queries go stale and are asked again, retries included. */
async function loseTheServer(page: Page, mock: MockBackend) {
  await page.waitForLoadState('networkidle')
  mock.override({ match: (t) => t.startsWith('rest/') || t.startsWith('rpc/'), status: 500, body: { message: 'boom' } })
  const before = mock.log.length
  await page.clock.fastForward('10:00')
  await wake(page)
  await expect.poll(() => mock.log.length).toBeGreaterThan(before)
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(150)
    await page.clock.fastForward('00:05')
  }
  await page.waitForLoadState('networkidle')
}

const headings = (page: Page) => page.locator('main h2, main h3, [role=dialog] h2, [role=dialog] h3').allInnerTexts()

/** Everything has arrived: no grey bars left and the headings no longer change. (The network falls quiet before the last of it is drawn.) */
async function settled(page: Page) {
  await page.waitForLoadState('networkidle')
  await expect(page.locator('[data-skeleton]').filter({ visible: true })).toHaveCount(0)
  let last = ''
  await expect
    .poll(async () => {
      const now = JSON.stringify(await headings(page))
      const same = now === last
      last = now
      return same
    }, { intervals: [500, 500, 1000] })
    .toBe(true)
}

/** The page as it was, with no "Couldn't load" anywhere. */
async function keeps(page: Page, mock: MockBackend) {
  await settled(page)
  const before = await headings(page)
  expect(before.length).toBeGreaterThan(0)
  await loseTheServer(page, mock)
  await expect(page.getByText(/Couldn.t (load|read)/)).toHaveCount(0)
  expect(await headings(page)).toEqual(before)
}

const open = (page: Page, mock: MockBackend, who = P.priya, stage: 'before' | 'during' = 'before') => sessionPage(page, mock, who, stage, undefined, undefined, true)

test('Today keeps its cards, notes, cost and to-dos', async ({ page, mock }) => {
  const p = await open(page, mock)
  await p.goto(J)
  await expect(p.getByRole('region', { name: 'Your to-dos' })).toBeVisible()
  await keeps(p, mock)
  await expect(p.getByText("Nothing needs you right now.")).toHaveCount(0)
})

test('Today on the trip keeps what it had', async ({ page, mock }) => {
  const p = await open(page, mock, P.priya, 'during')
  await p.goto(J)
  await expect(p.getByRole('button', { name: 'Add expense' })).toBeVisible()
  await keeps(p, mock)
})

test('Plan keeps its days', async ({ page, mock }) => {
  const p = await open(page, mock, P.priya, 'during')
  await p.goto(`${J}/plan`)
  await p.getByRole('button', { name: /^Days/ }).or(p.getByRole('radio', { name: /^Days/ })).or(p.getByRole('tab', { name: /^Days/ })).first().click()
  await expect(p.getByRole('heading').nth(1)).toBeVisible()
  await keeps(p, mock)
})

test('Plan keeps its questions', async ({ page, mock }) => {
  const p = await open(page, mock)
  await p.goto(`${J}/plan`)
  await p.getByRole('button', { name: /^Questions/ }).or(p.getByRole('radio', { name: /^Questions/ })).or(p.getByRole('tab', { name: /^Questions/ })).first().click()
  await expect(p.getByRole('heading', { name: /Needs your answer|Open|Decided/ }).first()).toBeVisible()
  await keeps(p, mock)
})

test('Plan keeps its map', async ({ page, mock }) => {
  const p = await open(page, mock)
  await p.goto(`${J}/plan`)
  await p.getByRole('button', { name: /^Map/ }).or(p.getByRole('radio', { name: /^Map/ })).or(p.getByRole('tab', { name: /^Map/ })).first().click()
  await expect(p.locator('.leaflet-container')).toBeVisible()
  await loseTheServer(p, mock)
  await expect(p.getByText(/Couldn.t (load|read)/)).toHaveCount(0)
  await expect(p.locator('.leaflet-container')).toBeVisible()
})

test('the To-dos sheet keeps its list', async ({ page, mock }) => {
  const p = await open(page, mock)
  await p.goto(`${J}?sheet=todos`)
  await expect(p.getByRole('dialog').getByRole('heading', { level: 3 }).first()).toBeVisible()
  await keeps(p, mock)
})

test('the recap keeps its numbers', async ({ page, mock }) => {
  const p = await open(page, mock, P.priya, 'during')
  await p.goto(`${J}?sheet=recap`)
  await expect(p.getByRole('dialog').getByRole('heading').nth(1)).toBeVisible()
  await keeps(p, mock)
})

test('the calendar link sheet keeps what it knows', async ({ page, mock }) => {
  const p = await open(page, mock)
  await p.goto(J)
  await p.getByRole('button', { name: /more|menu/i }).first().click()
  await p.getByRole('button', { name: /calendar/i }).or(p.getByRole('menuitem', { name: /calendar/i })).first().click()
  const sheet = p.getByRole('dialog', { name: 'Add to your calendar' })
  // WebKit under the installed clock hands the answer over only once time moves.
  await expect(async () => {
    await p.clock.fastForward('00:02')
    await expect(sheet.getByRole('button', { name: /calendar link|Make a new link/ })).toBeVisible({ timeout: 500 })
  }).toPass()
  await loseTheServer(p, mock)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: /calendar link|Make a new link/ })).toBeVisible()
})
