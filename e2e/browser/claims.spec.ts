/** Who had what: claim an item and save it, and the public page behind the email link. Against the mock; no sign-in on the public page. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, CLAIM_CODE } from '../support/test'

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
