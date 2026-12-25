/**
 * After a payment is marked, recorded or confirmed, Money, the card, the button and Today's row change with no reload (review 168 B1). The same
 * payments are read by two queries; only one used to be read again. A refused write shows nothing as done.
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { pinDate } from '../support/clock'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const FROZEN_ROW = '00000000-0000-4000-8000-000000000598'

async function japow(page: Page, mock: MockBackend, who: 'olivia' | 'priya', frozen: boolean) {
  const db = makeDesignDb()
  if (frozen) {
    Object.assign(db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: { transactions: [], balances: [], created_at: NOW }, settlement_snapshot_at: NOW, settlement_snapshot_by: P.olivia })
    const pending = db.settlements.find((s) => s.id === D.settlePending)!
    db.settlements.push({ ...pending, id: FROZEN_ROW, from_user_id: P.priya, to_user_id: P.olivia, amount: 1205.45, status: 'suggested', settled_at: null, payment_method: null, recorded_adhoc: false })
  }
  mock.db = db
  mock.currentUserId = P[who]
  mock.clock = NOW
  await pinDate(page.context(), NOW)
  const session = sessionFor(mock.user(P[who]))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
  await page.goto(`/${D.japow}/money`)
  return db
}

const main = (page: Page) => page.locator('main')
const headline = (page: Page) => main(page).getByRole('heading', { level: 2 }).first()
const tab = async (page: Page, name: 'Today' | 'Money') => page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${name}`) }).filter({ visible: true }).first().click()
const settleSheet = (page: Page) => page.getByRole('dialog', { name: 'Settle up' })

test.describe('the payer', () => {
  test('frozen: after "Mark as paid", Money and Today say it has been sent', async ({ page, mock }) => {
    await japow(page, mock, 'priya', true)
    await expect(headline(page)).toContainText('You owe £1,205.45')
    await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
    await settleSheet(page).getByRole('button', { name: 'Mark paid', exact: true }).click()
    await page.getByRole('dialog', { name: 'Mark as paid' }).getByRole('button', { name: 'Mark as paid', exact: true }).click()
    await expect(settleSheet(page).getByRole('button', { name: 'Mark paid', exact: true })).toHaveCount(0)
    await settleSheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(headline(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet')
    await expect(main(page)).not.toContainText('You owe £1,205.45')
    await expect(main(page)).not.toContainText('still have')
    await tab(page, 'Today')
    await expect(main(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet')
    await expect(main(page)).not.toContainText('You owe £1,205.45')
  })

  test('not frozen: after "I\'ve paid this", Money and Today say it has been sent', async ({ page, mock }) => {
    await japow(page, mock, 'priya', false)
    await expect(headline(page)).toContainText('You owe £1,205.45')
    await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
    await settleSheet(page).getByRole('button', { name: "I've paid this" }).first().click()
    await settleSheet(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
    await expect(settleSheet(page).getByRole('button', { name: "I've paid this" })).toHaveCount(0)
    await settleSheet(page).getByRole('button', { name: 'Close' }).click()
    await expect(headline(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet')
    await expect(main(page)).not.toContainText('You owe £1,205.45')
    await tab(page, 'Today')
    await expect(main(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet')
  })

  for (const frozen of [true, false]) {
    test(`${frozen ? 'frozen' : 'not frozen'}: a refused payment does not show as sent`, async ({ page, mock }) => {
      await japow(page, mock, 'priya', frozen)
      mock.override({ match: (t) => t === 'rpc/set_payment_status' || t === 'rpc/record_payment', status: 500, body: { message: 'down' } })
      await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
      if (frozen) {
        await settleSheet(page).getByRole('button', { name: 'Mark paid', exact: true }).click()
        const sheet = page.getByRole('dialog', { name: 'Mark as paid' })
        await sheet.getByRole('button', { name: 'Mark as paid', exact: true }).click()
        await expect(page.getByText("Couldn't mark as paid")).toBeVisible()
        await sheet.getByRole('button', { name: 'Close' }).click()
      } else {
        await settleSheet(page).getByRole('button', { name: "I've paid this" }).first().click()
        await settleSheet(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
        await expect(settleSheet(page).getByRole('alert').first()).toBeVisible()
      }
      await settleSheet(page).getByRole('button', { name: 'Close' }).click()
      await expect(headline(page)).toContainText('You owe £1,205.45')
      await expect(main(page)).not.toContainText('sent to Olivia')
    })
  }
})

/**
 * A record on its way (review 170 S2): the new figure shows at once, and everything that records a payment is busy until the payments have been
 * read again, so a second tap records nothing.
 */
test.describe('the payer, on a slow connection', () => {
  const HELD = 6000
  const slowReads = (mock: MockBackend) => mock.override({ match: (t, m) => m === 'GET' && /^rest\/(settlements|expenses)/.test(t), delay: HELD })
  const records = (mock: MockBackend) => mock.writes.filter((w) => w.target === 'rpc/record_payment').length
  const recordButton = (scope: import('@playwright/test').Locator) => scope.getByRole('button', { name: /^Record a payment/ }).first()

  test('after "I\'ve paid this" the new figure shows at once and a second tap records nothing', async ({ page, mock }) => {
    await japow(page, mock, 'priya', false)
    await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
    await settleSheet(page).getByRole('button', { name: "I've paid this" }).first().click()
    slowReads(mock)
    await settleSheet(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
    // well inside the time the re-read is held back for
    await expect(settleSheet(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet', { timeout: HELD / 3 })
    await expect(settleSheet(page).getByRole('button', { name: "I've paid this" })).toHaveCount(0)
    await expect(settleSheet(page)).not.toContainText('You owe £1,205.45')
    const record = recordButton(settleSheet(page))
    await expect(record).toHaveAttribute('aria-disabled', 'true')
    await expect(record).toContainText('Saving your last payment')
    // Forced, because it is marked busy; so wait for it to hold still first, which force does not.
    await record.scrollIntoViewIfNeeded()
    await record.click({ force: true })
    await expect(page.getByRole('dialog', { name: 'Record a payment' })).toHaveCount(0)
    expect(records(mock)).toBe(1)
    await expect(record).not.toHaveAttribute('aria-disabled', 'true', { timeout: HELD * 3 })
    await expect(settleSheet(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet')
  })

  test('after "Record a payment" on Money the new figure shows at once and the button waits', async ({ page, mock }) => {
    await japow(page, mock, 'priya', false)
    await recordButton(main(page)).click()
    const sheet = page.getByRole('dialog', { name: 'Record a payment' })
    await expect(sheet.getByRole('button', { name: /^Record .*1,205\.45/ })).toBeVisible()
    slowReads(mock)
    await sheet.getByRole('button', { name: /^Record .*1,205\.45/ }).dblclick()
    await expect(headline(page)).toContainText('£1,205.45 sent to Olivia, not confirmed yet', { timeout: HELD / 3 })
    const again = recordButton(main(page))
    await expect(again).toHaveAttribute('aria-disabled', 'true')
    // Forced, because it is marked busy; so wait for it to hold still first, which force does not.
    await again.scrollIntoViewIfNeeded()
    await again.click({ force: true })
    await expect(sheet).toHaveCount(0)
    expect(records(mock)).toBe(1)
    await expect(again).not.toHaveAttribute('aria-disabled', 'true', { timeout: HELD * 3 })
  })

  test('a refused record goes back to the old figure and says why', async ({ page, mock }) => {
    await japow(page, mock, 'priya', false)
    await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
    await settleSheet(page).getByRole('button', { name: "I've paid this" }).first().click()
    mock.override({ match: (t) => t === 'rpc/record_payment', delay: 1500, status: 500, body: { message: 'down' } })
    await settleSheet(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
    await expect(settleSheet(page)).toContainText('sent to Olivia, not confirmed yet', { timeout: 1200 })
    await expect(settleSheet(page).getByRole('alert').first()).toBeVisible()
    await expect(settleSheet(page)).toContainText('You owe £1,205.45')
    await expect(settleSheet(page)).not.toContainText('sent to Olivia')
    await expect(settleSheet(page).getByRole('button', { name: "I've paid this" }).first()).not.toHaveAttribute('aria-disabled', 'true')
  })
})

test.describe('the receiver', () => {
  const asks = (page: Page) => main(page).getByText("Jun says they sent you £150.00", { exact: true })

  for (const frozen of [false, true]) {
    test(`${frozen ? 'frozen' : 'not frozen'}: after "Confirm received" on Money, the card, the button and Today's row go`, async ({ page, mock }) => {
      await japow(page, mock, 'olivia', frozen)
      await expect(asks(page)).toBeVisible()
      const before = await headline(page).textContent()
      await main(page).getByRole('button', { name: 'Confirm received' }).click()
      await expect(asks(page)).toHaveCount(0)
      // the history line is written although the card has gone from the screen
      await expect.poll(() => mock.writes.filter((w) => w.target === 'rest/activity_feed').length).toBeGreaterThan(0)
      await expect(main(page).getByRole('button', { name: 'Confirm received' })).toHaveCount(0)
      await expect(main(page)).not.toContainText('Jun says they sent you')
      await expect(headline(page)).toHaveText(before!)
      await tab(page, 'Today')
      await expect(main(page)).not.toContainText('£150.00')
    })

    test(`${frozen ? 'frozen' : 'not frozen'}: after confirming on the Settle up sheet, Money under it has changed`, async ({ page, mock }) => {
      await japow(page, mock, 'olivia', frozen)
      await expect(asks(page)).toBeVisible()
      await main(page).getByRole('button', { name: 'Settle up', exact: true }).click()
      await settleSheet(page).getByRole('button', { name: 'Confirm received' }).first().click()
      await expect(settleSheet(page).getByRole('button', { name: 'Confirm received' })).toHaveCount(0)
      await settleSheet(page).getByRole('button', { name: 'Close' }).click()
      await expect(main(page)).not.toContainText('Jun says they sent you')
      await expect(main(page).getByRole('button', { name: 'Confirm received' })).toHaveCount(0)
    })
  }

  test('a refused confirm puts the card back', async ({ page, mock }) => {
    await japow(page, mock, 'olivia', false)
    mock.override({ match: (t) => t === 'rpc/set_payment_status', status: 500, body: { message: 'down' } })
    await main(page).getByRole('button', { name: 'Confirm received' }).click()
    await expect(page.getByText("Couldn't confirm payment")).toBeVisible()
    await expect(asks(page)).toBeVisible()
    await expect(main(page).getByRole('button', { name: 'Confirm received' })).toBeVisible()
  })

  test('with no signal the button says so and nothing is shown as done', async ({ page, mock, context }) => {
    await japow(page, mock, 'olivia', false)
    await expect(asks(page)).toBeVisible()
    await context.setOffline(true)
    await expect(main(page).getByRole('button', { name: /Confirm received/ })).toHaveAttribute('aria-disabled', 'true')
    await main(page).getByRole('button', { name: /Confirm received/ }).click({ force: true })
    await expect(asks(page)).toBeVisible()
    expect(mock.writes.filter((w) => w.target === 'rpc/set_payment_status')).toEqual([])
    await context.setOffline(false)
  })
})
