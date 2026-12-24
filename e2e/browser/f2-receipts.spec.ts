/** Fix round 2, receipts and the expense form: the saved copy, a finished receipt, large text, freezing with leftovers, "like last time". */
import type { Page } from '@playwright/test'
import { test, expect, signIn, CLAIM_CODE, ID, NOW_DURING } from '../support/test'
import type { MockBackend } from '../support/mock'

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

test('a finished receipt says nothing about tapping items', async ({ page, mock }) => {
  Object.assign(receipt(mock), { claims_sent_at: '2027-01-01T10:00:00Z', claim_deadline: '2027-02-01T18:00:00Z', claims_closed_at: '2027-01-02T10:00:00Z' })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(page.getByText('This receipt is finished, so nothing can be changed.', { exact: false })).toBeVisible()
  await expect(page.getByText('Tap the items you had.')).toHaveCount(0)
  await expect(page.getByText(/Reply by/)).toHaveCount(0)
  await expect(page.getByText(/closed this on/)).toBeVisible()
})

test('"Something wrong?" stays on a 320px screen at twice the text size', async ({ page, mock }) => {
  // Frozen balances: the sheet has no "Edit" beside it, the button alone.
  Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { settlement_snapshot: { transactions: [], balances: [] }, settlement_snapshot_at: NOW_DURING })
  const expense = mock.db.expenses.find((e) => e.trip_id === ID.tripPlan && e.id !== ID.expReceipt)!
  await page.setViewportSize({ width: 320, height: 568 })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}/money?expense=${expense.id}`)
  const ask = page.getByRole('dialog').getByRole('button', { name: 'Something wrong?' })
  await expect(ask).toBeVisible()
  await page.addStyleTag({ content: 'html{font-size:200% !important}' })
  await page.waitForTimeout(400)
  const box = (await ask.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  expect(await page.getByRole('dialog').evaluate((d) => [...d.querySelectorAll('*')].filter((el) => el.getBoundingClientRect().right > 320.5 && !el.closest('.sr-only')).length)).toBe(0)
})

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
  console.log(await sheet.evaluate((d) => [...d.querySelectorAll('button')].filter((b) => /Split/.test(b.textContent ?? '')).map((b) => { const r = b.getBoundingClientRect(); return `${b.textContent}|${r.x},${r.y},${r.width},${r.height}` })))
  const [a, b] = [(await split.boundingBox())!, (await again.boundingBox())!]
  expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(8)
  await again.click()
  await expect(sheet.getByRole('button', { name: /^Split equally between 1 person/ })).toBeVisible()
  expect(mock.writes.filter((w) => w.target.startsWith('rpc/save_expense'))).toHaveLength(0)
})
