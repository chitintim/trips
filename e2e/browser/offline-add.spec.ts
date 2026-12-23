/** Without signal, every way in to "Add expense" opens the form and keeps what is typed on this phone; the rest of Add waits for signal. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

test.use({ timezoneId: 'Asia/Tokyo' })

const T = `/${ID.tripPlan}`
const bottomAdd = (page: Page) => page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first()

async function cutAfterLoading(page: Page, mock: MockBackend, path: string) {
  await duringTrip(page, mock)
  await signIn(page, mock, 'participant')
  await page.goto(path)
  await expect(page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first()).toBeVisible()
  // The form's files have to be on the phone before the signal goes (the app fetches them while idle).
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => /ExpenseEditorWizard-[\w-]+\.js$/.test(e.name)))
  await page.waitForLoadState('networkidle')
  await page.context().setOffline(true)
  await expect(page.getByText(/no signal/i).first()).toBeVisible()
}

const WAYS = [
  { name: 'Today', path: T, open: (page: Page) => page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click() },
  { name: 'Money', path: `${T}/money`, open: (page: Page) => page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click() },
  {
    name: 'the bottom bar’s Add',
    path: T,
    open: async (page: Page) => {
      await bottomAdd(page).click()
      await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: /^Expense/ }).click()
    },
  },
]

for (const way of WAYS) {
  test(`from ${way.name}: the form opens, keeps the expense, and nothing is sent`, async ({ page, mock }) => {
    await cutAfterLoading(page, mock, way.path)
    await way.open(page)
    await page.getByRole('textbox', { name: 'Amount' }).fill('1200')
    await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift pass')
    const before = mock.writes.length
    await page.getByRole('button', { name: 'Keep on this phone' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('1 expense on this phone, not added yet')).toBeVisible()
    expect(mock.writes.length).toBe(before)
  })
}

test('the other rows of Add say they need signal, and are unavailable', async ({ page, mock }) => {
  await cutAfterLoading(page, mock, T)
  await bottomAdd(page).click()
  const sheet = page.getByRole('dialog', { name: 'Add' })
  const rows = sheet.getByRole('button').filter({ hasText: 'Needs signal' })
  expect(await rows.count()).toBeGreaterThanOrEqual(4)
  for (const row of await rows.all()) await expect(row).toHaveAttribute('aria-disabled', 'true')
  await expect(sheet.getByRole('button', { name: /^Expense/ })).not.toHaveAttribute('aria-disabled', 'true')
})
