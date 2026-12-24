/**
 * Pay buttons at Settle up, against the mock. A provider is never loaded: every provider address is answered here with an empty page and recorded.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openTripMenuItem } from '../support/app'
import type { MockBackend } from '../support/mock'

const PROVIDERS = /^https:\/\/(monzo\.me|paypal\.me|revolut\.me|wise\.com|(qr\.)?payme\.hsbc\.com\.hk)\//

async function stubProviders(context: BrowserContext) {
  const opened: string[] = []
  await context.route(PROVIDERS, (route) => {
    opened.push(route.request().url())
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>stub</title>' })
  })
  return opened
}

function giveOliveHandles(mock: MockBackend, changedAt = '2026-01-03T10:00:00Z') {
  mock.db.payment_handles = [{ user_id: ID.olive, handles: { monzo: 'olive', paypal: 'OliveO', uk_sort_code: '123456', uk_account_number: '12345678' }, added_at: '2025-12-01T10:00:00Z', changed_at: changedAt }]
}

const settleUp = async (page: Page, mock: MockBackend) => {
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('button', { name: 'My payment details' })).toBeVisible()
}

async function openLink(page: Page, name: string | RegExp) {
  const popup = page.context().waitForEvent('page')
  await page.getByRole('link', { name }).click()
  const p = await popup
  await p.waitForLoadState()
  await p.close()
}

test('each button opens exactly the built address, and nothing is written until "Yes"', async ({ page, context, mock }) => {
  giveOliveHandles(mock)
  const opened = await stubProviders(context)
  await settleUp(page, mock)

  const paypal = page.getByRole('link', { name: /with PayPal/ })
  await expect(paypal).toBeVisible()
  const name = (await paypal.textContent())!
  const amount = /£([0-9.]+)/.exec(name)![1]
  await expect(paypal).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(page.getByText(/The money goes straight to Olive, never through this app\./).first()).toBeVisible()
  await expect(page.getByText(/Olive.* changed how they'd like to be paid on/)).toBeVisible()

  await openLink(page, /with PayPal/)
  await openLink(page, /^Pay .+ with Monzo$/)
  expect(opened).toEqual([`https://paypal.me/OliveO/${amount}GBP`, 'https://monzo.me/olive'])
  expect(mock.writesTo('rpc/record_payment')).toHaveLength(0)

  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const question = page.getByRole('region', { name: 'Did you pay?' })
  await expect(question).toContainText(`£${amount}`)
  await question.getByRole('button', { name: 'Yes, mark as paid' }).click()
  await expect.poll(() => mock.writesTo('rpc/record_payment').length).toBe(1)
  expect(mock.writesTo('rpc/record_payment')[0].body).toMatchObject({ p_to_user: ID.olive, p_amount: Number(amount), p_method: 'Monzo' })
  await expect(question).toHaveCount(0)
})

test('the question survives a reload, and "Not yet" writes nothing; a fresh change carries a caution', async ({ page, context, mock }) => {
  giveOliveHandles(mock, new Date(Date.now() - 3_600_000).toISOString())
  await stubProviders(context)
  await settleUp(page, mock)
  await expect(page.getByRole('alert').filter({ hasText: 'changed in the last 24 hours' })).toBeVisible()
  await page.getByRole('button', { name: 'Copy bank details' }).click()
  await page.reload()
  const question = page.getByRole('region', { name: 'Did you pay?' })
  await expect(question).toBeVisible()
  await question.getByRole('button', { name: 'Not yet' }).click()
  await expect(question).toHaveCount(0)
  expect(mock.writes.filter((w) => w.target === 'rpc/record_payment' || w.target === 'rest/settlements')).toEqual([])
})

test('saving how you like to be paid sends only the validated parts', async ({ page, mock }) => {
  mock.override({ match: (target) => target === 'rpc/set_payment_handles', body: { changed_at: new Date().toISOString() } })
  await settleUp(page, mock)
  await page.getByRole('button', { name: 'My payment details' }).click()
  const sheet = page.getByRole('dialog', { name: "How you'd like to be paid" })
  await sheet.getByLabel('Monzo.me username').fill('https://evil.example/x')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet.getByText('Letters and numbers only: the part after monzo.me/')).toBeVisible()
  expect(mock.writesTo('rpc/set_payment_handles')).toHaveLength(0)
  await sheet.getByLabel('Monzo.me username').fill('monzo.me/patp')
  await sheet.getByLabel('UK bank: sort code').fill('12-34-56')
  await sheet.getByLabel('UK bank: account number').fill('12345678')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => mock.writesTo('rpc/set_payment_handles').length).toBe(1)
  expect(mock.writesTo('rpc/set_payment_handles')[0].body).toEqual({ p_handles: { monzo: 'patp', uk_sort_code: '123456', uk_account_number: '12345678' } })
  expect(mock.writesTo('rest/users')).toHaveLength(0)
})

test('the same sheet opens from Profile, on top of it, and saving leaves the profile form alone', async ({ page, mock }) => {
  mock.override({ match: (target) => target === 'rpc/set_payment_handles', body: { changed_at: new Date().toISOString() } })
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  await openTripMenuItem(page, 'Profile')
  await page.getByRole('button', { name: 'Edit payment details' }).click()
  const sheet = page.getByRole('dialog', { name: "How you'd like to be paid" })
  await sheet.getByLabel('PayPal.Me username').fill('PatP')
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => mock.writesTo('rpc/set_payment_handles').length).toBe(1)
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Profile' })).toBeVisible()
  expect(mock.writesTo('rest/users')).toHaveLength(0)
})

/** Words (not web addresses or hyphenated ones) drawn over two lines inside the sheet. `numbersOnly` for 320px. */
const splitWords = (page: Page, numbersOnly: boolean) =>
  page.getByRole('dialog').evaluate((sheet, onlyNumbers) => {
    const out: string[] = []
    const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (const word of (node.textContent ?? '').matchAll(/\S+/g)) {
        if (word[0].includes('/') || (onlyNumbers ? !/\d/.test(word[0]) : word[0].includes('-') && !/\d/.test(word[0]))) continue
        const range = document.createRange()
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)))
        if (lines.size > 1) out.push(word[0])
      }
    }
    return out
  }, numbersOnly)

const BANK = { rails: [{ label: 'Bank transfer', value: 'Sort 00-00-00 · Acc 00000000 (example)' }] }

for (const width of [390, 320]) {
  test(`at ${width}px: bank lines break only at spaces, the copy buttons make one column, "I've paid this" comes before "Record a payment"`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 844 })
    giveOliveHandles(mock)
    for (const id of [ID.olive, ID.pat]) mock.db.users.find((u) => u.id === id)!.payment_details = BANK
    await settleUp(page, mock)
    await expect(page.getByTestId('pay-options')).toBeVisible()

    expect(await splitWords(page, width === 320)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

    await expect(page.getByText('Reference: Pat Alpine Plannin')).toBeVisible()
    // The boxes below are read one after another: with the sheet still sliding up, two of them come from two different moments.
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))))
    const boxes = []
    for (const name of ['Copy bank details', 'Copy details', /^Copy amount £[0-9.]+$/, 'Copy reference']) {
      boxes.push((await page.getByRole('button', { name, exact: typeof name === 'string' }).boundingBox())!)
    }
    expect(new Set(boxes.map((b) => `${Math.round(b.x)} ${Math.round(b.width)}`)).size).toBe(1)

    // the row's own button does the job; "Record a payment" is a row in the list at the end
    const paid = (await page.getByRole('button', { name: "I've paid this" }).boundingBox())!
    const record = (await page.getByRole('dialog').getByRole('button', { name: 'Record a payment' }).boundingBox())!
    expect(paid.y).toBeLessThan(record.y)
  })
}

test('a payment marked paid that is not what would be asked for now carries a notice saying both amounts', async ({ page, mock }) => {
  mock.db.settlements.push({ ...mock.db.settlements[0], id: '00000000-0000-4000-8000-000000000501', trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 150, status: 'marked_paid' })
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  // Olive is the one being paid: her card says what it means if it arrived and if it did not
  const warning = page.getByRole('dialog').getByText(/^You were owed £[\d.,]+, so £[\d.,]+ of this is extra\./)
  await expect(warning).toBeVisible()
  // drawn as the shared notice: its own tinted box with an icon
  expect(await warning.evaluate((el) => getComputedStyle(el.closest('.rounded-card.flex')!).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
})
