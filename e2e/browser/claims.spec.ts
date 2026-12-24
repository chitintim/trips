/** Who had what: claim an item and save it, and the public page behind the email link. Against the mock; no sign-in on the public page. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, CLAIM_CODE, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

/** Nothing sticks out sideways, and every button, link-button and tick on screen is at least 44px high. */
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  for (const el of await page.getByRole('button').or(page.getByRole('checkbox')).all()) {
    if (!(await el.isVisible())) continue
    const box = (await el.boundingBox())!
    expect(box.height, (await el.getAttribute('aria-label')) ?? (await el.innerText())).toBeGreaterThanOrEqual(43.5)
  }
}

test('claim an item and save it; "Save my items" says what is missing instead of going pale', async ({ page, mock, problems }) => {
  mock.override({ match: (target) => target === 'rpc/set_my_receipt_claims', body: { ok: true } })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  const save = page.getByRole('button', { name: 'Save my items' })
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Tap the items you had first.' })).toBeVisible()
  expect(mock.writesTo('rpc/set_my_receipt_claims')).toHaveLength(0)

  await page.getByRole('button', { name: 'Increase claimed quantity for Yakitori' }).click()
  await save.click()
  await expect.poll(() => mock.writesTo('rpc/set_my_receipt_claims').length).toBe(1)
  await fits(page)
  expect(problems.pageErrors).toEqual([])
})

test('the payer side: "Sort out the rest" appears once on both views, and both fit at 320px', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  for (const address of [`/claim/${CLAIM_CODE}`, `/claim/${CLAIM_CODE}?assign=1`]) {
    await page.goto(address)
    await expect(page.getByRole('button', { name: 'Sort out the rest' })).toHaveCount(1)
    await fits(page)
  }
  await expect(page.getByRole('button', { name: /^Done/ })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
})

test('the public receipt page from the email: the items and the answer buttons, no sign-in', async ({ page, problems }) => {
  await page.goto('/receipt#t=fake-receipt-token')
  await expect(page.getByRole('heading', { name: /Izakaya receipt/ })).toBeVisible()
  await expect(page.getByRole('button', { name: "That's everything" })).toBeVisible()
  await fits(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await fits(page)
  expect(problems.pageErrors).toEqual([])
})

/** The receipt sent to the table, so a reply is wanted. */
function sendToTable(mock: MockBackend) {
  const receipt = mock.db.expenses.find((e) => e.id === ID.expReceipt)!
  Object.assign(receipt, { claims_sent_at: new Date().toISOString(), claim_deadline: new Date(Date.now() + 3 * 86_400_000).toISOString() })
}

/** The words on the filled buttons now showing. */
const filled = (page: Page) =>
  page.locator('button:visible').evaluateAll((all) => all.filter((b) => b.className.includes('bg-[var(--action)]')).map((b) => (b.textContent ?? '').trim()))

const replyWrites = (mock: MockBackend) => mock.writes.map((w) => w.target).filter((t) => t === 'rpc/set_my_receipt_claims' || t === 'rpc/respond_to_receipt')

test('one filled button by state: "That\'s everything" before a tap, "Save my items" while taps wait', async ({ page, mock }) => {
  sendToTable(mock)
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  const everything = page.getByRole('button', { name: "That's everything" })
  const save = page.getByRole('button', { name: 'Save my items' })
  await expect.poll(() => filled(page)).toEqual(["That's everything"])
  await expect(save).toHaveCount(0)
  await expect(page.getByText('Your total')).toBeVisible()

  await page.getByRole('button', { name: 'Increase claimed quantity for Yakitori' }).click()
  await expect.poll(() => filled(page)).toEqual(['Save my items'])
  await expect(everything).toHaveCount(0)
  await fits(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await expect(save).toBeInViewport()
  await fits(page)
})

test('with items already theirs and nothing new, only "That\'s everything" is at the foot', async ({ page, mock }) => {
  sendToTable(mock)
  const line = mock.db.expense_line_items.find((l) => l.expense_id === ID.expReceipt)!
  mock.db.expense_item_claims.push({ id: '00000000-0000-4000-9000-00000000c1a1', line_item_id: line.id, expense_id: ID.expReceipt, user_id: ID.pat, quantity_claimed: 1, amount_owed: 1, created_by: ID.pat, source: 'self' })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect.poll(() => filled(page)).toEqual(["That's everything"])
  await expect(page.getByRole('button', { name: 'Save my items' })).toHaveCount(0)
})

test('no reply to give: the payer keeps "Save my items" with its missing line', async ({ page, mock }) => {
  sendToTable(mock)
  await signIn(page, mock, 'organiser')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(page.getByRole('button', { name: 'Save my items' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save my items' })).toHaveAttribute('data-incomplete', '')
  // Filled like any main button while incomplete, and the only one.
  await expect.poll(() => filled(page)).toEqual(['Save my items'])
  await page.getByRole('button', { name: 'Save my items' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Tap the items you had first.' })).toBeVisible()
})

test('two unsaved items are saved first; then "That\'s everything" sends the reply', async ({ page, mock }) => {
  sendToTable(mock)
  mock.override({ match: (target) => target === 'rpc/set_my_receipt_claims' || target === 'rpc/respond_to_receipt', body: { ok: true } })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await page.getByRole('button', { name: 'Increase claimed quantity for Yakitori' }).click()
  await page.getByRole('button', { name: 'Increase claimed quantity for Ramen' }).click()
  // The server takes them, so the page has nothing left to save.
  const lines = mock.db.expense_line_items.filter((l) => l.expense_id === ID.expReceipt)
  lines.forEach((l, i) => mock.db.expense_item_claims.push({ id: `00000000-0000-4000-9000-00000000c2a${i}`, line_item_id: l.id, expense_id: ID.expReceipt, user_id: ID.pat, quantity_claimed: 1, amount_owed: 10, created_by: ID.pat, source: 'self' }))
  await page.getByRole('button', { name: 'Save my items' }).click()
  await page.getByRole('button', { name: "That's everything" }).click()
  await expect.poll(() => replyWrites(mock)).toEqual(['rpc/set_my_receipt_claims', 'rpc/respond_to_receipt'])
  expect((mock.writesTo('rpc/set_my_receipt_claims')[0].body as { p_lines: unknown[] }).p_lines).toHaveLength(2)
  expect(mock.writesTo('rpc/respond_to_receipt')[0].body).toMatchObject({ p_response: 'done' })
})

test('a save that fails sends no reply and keeps the taps', async ({ page, mock }) => {
  sendToTable(mock)
  mock.override({ match: (target) => target === 'rpc/set_my_receipt_claims', status: 500, body: { message: 'nope' } })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await page.getByRole('button', { name: 'Increase claimed quantity for Yakitori' }).click()
  await page.getByRole('button', { name: 'Save my items' }).click()
  await expect(page.getByText("Couldn't save your claims")).toBeVisible()
  expect(mock.writesTo('rpc/respond_to_receipt')).toHaveLength(0)
  await expect(page.getByRole('button', { name: 'Save my items' })).toBeVisible()
  await expect(page.getByText('You: 1/2')).toBeVisible()
})

test('Who had what says who the rest stays with, and draws Undo only once there is something to undo', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  await page.goto(`/claim/${CLAIM_CODE}?assign=1`)
  await expect(page.getByText('Until it is placed, it stays with you.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Olive Organiser, Yakitori' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
})

test('the organiser who did not pay is told it stays with the payer', async ({ page, mock }) => {
  mock.db.expenses.find((e) => e.id === ID.expReceipt)!.paid_by = ID.pat
  await signIn(page, mock, 'organiser')
  await page.goto(`/claim/${CLAIM_CODE}?assign=1`)
  await expect(page.getByText('Until it is placed, it stays with Pat.')).toBeVisible()
})
