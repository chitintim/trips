/** Fix round 2, receipts and the expense form: the saved copy, a finished receipt, large text, freezing with leftovers, "like last time". */
import type { Page } from '@playwright/test'
import { test, expect, signIn, CLAIM_CODE, ID, NOW_DURING } from '../support/test'
import type { MockBackend } from '../support/mock'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'

const receipt = (mock: MockBackend) => mock.db.expenses.find((e) => e.id === ID.expReceipt)!

/** Every read of the tables from now on fails, and the queries are old enough to be asked again. */
async function refreshFails(page: Page, mock: MockBackend) {
  mock.override({ match: (target, method) => method === 'GET' && target.startsWith('rest/'), status: 500, body: { message: 'internal error' } })
  await page.clock.setFixedTime(new Date(new Date(NOW_DURING).getTime() + 5 * 60_000))
  const before = mock.log.length
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  // Each query is tried twice before it gives up.
  await expect.poll(() => mock.log.slice(before).filter((l) => l.startsWith('GET rest/expense_allocation_links')).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await page.waitForTimeout(500)
}

test('the claim page keeps what it has when a refresh fails', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(page.getByRole('button', { name: 'One more Yakitori' })).toBeVisible()
  await refreshFails(page, mock)
  await expect(page.getByRole('button', { name: 'One more Yakitori' })).toBeVisible()
  await expect(page.getByText("Couldn't open this receipt")).toHaveCount(0)
})

test('the freeze dialog keeps the preview it has when a refresh fails', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/share_receipt_leftovers', body: { people: [{ user_id: ID.pat, amount: 7 }], unclaimed_total: 7 } })
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Freeze balances' }).click()
  const preview = page.getByRole('dialog').last().getByText(/^Would add: /).first()
  await expect(preview).toBeVisible()
  mock.overrides.length = 0
  mock.override({ match: (t) => t === 'rpc/share_receipt_leftovers', status: 500, body: { message: 'internal error' } })
  const before = mock.log.length
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => mock.log.slice(before).filter((l) => l.startsWith('POST rpc/share_receipt_leftovers')).length).toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(500)
  await expect(preview).toBeVisible()
})

test('a finished receipt says nothing about tapping items', async ({ page, mock }) => {
  Object.assign(receipt(mock), { claims_sent_at: '2027-01-01T10:00:00Z', claim_deadline: '2027-02-01T18:00:00Z', claims_closed_at: '2027-01-02T10:00:00Z' })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(page.getByText('This receipt is finished, so nothing can be changed.', { exact: false })).toBeVisible()
  await expect(page.getByText('Tap the items you had.')).toHaveCount(0)
  await expect(page.getByText(/Reply by/)).toHaveCount(0)
  await expect(page.getByText(/closed this on/)).toBeVisible()
})

// Read-only expense sheets of the design list (review 144): a finished trip's, and one of the viewer's own trip.
for (const nn of [122, 54]) {
  test(`${nn}: "Something wrong?" stays on a 320px screen at twice the text size`, async ({ page, mock }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await openScreen(page, mock, SCREENS.find((s) => s.nn === nn)!)
    await page.addStyleTag({ content: 'html{font-size:200% !important}' })
    await page.waitForTimeout(400)
    const found = await page.getByRole('dialog').evaluate((d) => {
      const ask = [...d.querySelectorAll('button')].find((b) => b.textContent === 'Something wrong?')!.getBoundingClientRect()
      const wide = [...d.querySelectorAll<HTMLElement>('*')].filter((el) => el.getBoundingClientRect().right > 320.5 && !el.closest('.sr-only')).map((el) => el.textContent!.slice(0, 30))
      return { left: ask.left, right: ask.right, width: ask.width, wide, body: d.scrollWidth - d.clientWidth }
    })
    expect(found, JSON.stringify(found)).toMatchObject({ wide: [], body: 0 })
    expect(found.left).toBeGreaterThanOrEqual(0)
    expect(found.right).toBeLessThanOrEqual(320)
  })
}

test('freezing with leftovers: the tap goes to the first receipt without a choice', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/share_receipt_leftovers', body: { shared: true } })
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Freeze balances' }).click()
  const sheet = page.getByRole('dialog').filter({ hasText: "Some items haven't been picked" }).last()
  await sheet.getByRole('button', { name: 'Share it out, then freeze' }).click()
  await expect(sheet.getByRole('alert').filter({ hasText: 'Choose what happens to the rest of each receipt.' })).toBeVisible()
  await expect(sheet.getByRole('radio').first()).toBeFocused()
  // Only the previews were asked for: nothing was placed.
  expect(mock.writesTo('rpc/share_receipt_leftovers').filter((w) => !(w.body as { p_preview?: boolean }).p_preview)).toHaveLength(0)
})

test('"Split it like last time" is a quiet button under the split line, and changes nothing until tapped', async ({ page, mock }) => {
  mock.db.expense_splits = mock.db.expense_splits.filter((s) => s.expense_id !== 'f2-last')
  mock.db.expenses.push({ ...mock.db.expenses.find((e) => e.trip_id === ID.tripPlan && e.id !== ID.expReceipt)!, id: 'f2-last', paid_by: ID.pat, created_at: '2027-01-03T10:00:00Z' })
  mock.db.expense_splits.push({ id: 'f2-split', expense_id: 'f2-last', user_id: ID.pat, amount: 5, split_type: 'equal' })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: /^Add expense/ }).first().click()
  const sheet = page.getByRole('dialog').last()
  const again = sheet.getByRole('button', { name: /^Split it like last time: you$/ })
  const split = sheet.getByRole('button', { name: /^Split equally between/ })
  await expect(again).toBeVisible()
  // Both read at once: the sheet may still be moving.
  const gap = await sheet.evaluate((d) => {
    const named = (re: RegExp) => [...d.querySelectorAll('button')].find((el) => re.test(el.textContent!.trim()))!.getBoundingClientRect()
    return named(/^Split it like last time/).top - named(/^Split equally between/).bottom
  })
  expect(gap).toBeGreaterThanOrEqual(7.5)
  await again.click()
  await expect(sheet.getByRole('button', { name: /^Split equally between 1 person/ })).toBeVisible()
  expect(mock.writes.filter((w) => w.target.startsWith('rpc/save_expense'))).toHaveLength(0)
})
