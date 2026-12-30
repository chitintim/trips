/** Review 131 S3, S4, S6, S7 and 127 note 4, in this area. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, duringTrip, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const CODES = [{ id: 'c1', kind: 'door', label: 'Chalet door', value: '4471#' }, { id: 'c2', kind: 'wifi', label: 'Wi-Fi', value: 'snowsnow' }]
const dialog = (page: Page) => page.getByRole('dialog').last()

test('removing a code asks first, with Keep it, and the focus goes to what is left', async ({ page, mock }) => {
  await duringTrip(page, mock)
  let items = CODES
  mock.override({ match: (t) => { if (t !== 'rpc/get_trip_essentials') return false; (mock.overrides.find((o) => o.body === CODES) ?? { body: null }).body = items; return true }, body: CODES })
  mock.override({ match: (t) => { if (t !== 'rpc/delete_trip_essential') return false; items = CODES.slice(1); return true }, body: {} })
  const logged: string[] = []
  page.on('console', (m) => logged.push(m.text()))
  await signIn(page, mock)
  await page.goto(T)
  await page.getByText('Chalet door').click()
  const remove = dialog(page).getByRole('button', { name: 'Remove', exact: true })
  await remove.focus()
  await page.keyboard.press('Enter')
  const ask = page.getByRole('dialog', { name: 'Remove this code?' })
  await expect(ask).toContainText('Chalet door')
  expect(mock.writesTo('rpc/delete_trip_essential')).toHaveLength(0)
  await ask.getByRole('button', { name: 'Keep it' }).focus()
  await page.keyboard.press('Enter')
  await expect(ask).toHaveCount(0)
  await expect(remove).toBeFocused()
  await remove.click()
  await ask.getByRole('button', { name: 'Remove code' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('Chalet door')).toHaveCount(0)
  expect(mock.writesTo('rpc/delete_trip_essential')).toHaveLength(1)
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-row]')?.textContent ?? document.activeElement?.tagName)).toContain('Wi-Fi')
  expect(logged.join(' ')).not.toContain('4471')
})

async function tell(page: Page, mock: MockBackend) {
  mock.override({ match: (t) => t === 'rpc/group_updates_go_out', body: true })
  await signIn(page, mock)
  await page.goto(T)
  // drawn a part at a time: a tap during it can land where the button was a moment ago
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Post a note' }).click()
  await dialog(page).getByLabel('Message').fill('Meet at 9')
  await dialog(page).getByRole('button', { name: 'Post', exact: true }).click()
  await page.getByRole('button', { name: 'Tell the group' }).click()
  return page.getByRole('dialog', { name: 'Tell the group' })
}

for (const way of ['Escape', 'Back', 'Close'] as const) {
  test(`"Tell the group" asks before dropping an edited message: ${way}`, async ({ page, mock }) => {
    const sheet = await tell(page, mock)
    await sheet.getByLabel('Message').fill('A long message, carefully typed')
    await expect.poll(() => page.evaluate(() => !!(history.state as { __sheet?: string } | null)?.__sheet)).toBe(true)
    if (way === 'Escape') await page.keyboard.press('Escape')
    else if (way === 'Back') await page.goBack()
    else await sheet.getByRole('button', { name: 'Close' }).click()
    const ask = page.getByRole('dialog', { name: 'Discard changes?' })
    await expect(ask).toBeVisible()
    await ask.getByRole('button', { name: /Keep/ }).click()
    await expect(sheet.getByLabel('Message')).toHaveValue('A long message, carefully typed')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: /^Discard/ }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

test('an untouched message closes at once', async ({ page, mock }) => {
  await tell(page, mock)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the places sentence is on Today once for somebody who has not replied', async ({ page, mock }) => {
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { confirmation_enabled: true, capacity_limit: 20, confirmation_deadline: null, status: 'confirming_participants' })
  Object.assign(mock.db.trip_participants.find((m) => m.trip_id === ID.tripPlan && m.user_id === ID.nora)!, { confirmation_status: 'pending' })
  await signIn(page, mock, 'nora')
  await page.goto(T)
  await expect(page.getByTestId('are-you-coming-card')).toBeVisible()
  await expect(page.getByText(/of 20 places taken/)).toHaveCount(1)
})

test('on the trip with nothing logged, "Your cost" says so and gives the planned figure as planned', async ({ page, mock }) => {
  await duringTrip(page, mock)
  mock.db.expenses = mock.db.expenses.filter((e) => e.trip_id !== ID.tripPlan)
  mock.db.expense_splits = []
  mock.db.expense_line_items = []
  await signIn(page, mock, 'participant')
  await page.goto(T)
  const figure = page.getByTestId('cost-figure')
  await expect(figure).toContainText('Nothing logged yet')
  await expect(figure).toContainText(/About £[\d,]+.* for you is planned/)
  await expect(figure).not.toContainText('so far')
})

test('a shared plan that holds a saved code says so', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/get_trip_essentials', body: [{ id: 'c1', kind: 'door', label: 'Door', value: 'bluebird' }] })
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('tab', { name: 'Days' }).click()
  await page.getByRole('button', { name: 'Share the whole plan' }).click()
  // "bluebird" looks like no code: only the saved list can know it.
  await dialog(page).getByLabel('Message').fill('Say bluebird at the door')
  await expect(dialog(page)).toContainText('This looks like a code or a password.')
})
