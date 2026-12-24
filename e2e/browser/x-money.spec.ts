/** One money position on Money: the lines person by person with waiting payments, a confirmation while the sum is open, and the archive sheet. */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'
import { openTripMenuItem } from '../support/app'

const J = `/${D.japow}`

/** Priya owes Olivia £100.00; Olivia has sent Priya £40.00 and nobody has confirmed it; Priya's same £30.00 is recorded twice. */
async function reverse(page: Page, mock: MockBackend, who: 'priya' | 'olivia') {
  // A clock that can be wound on, so coming back to the window reads the trip again.
  await page.clock.install({ time: new Date(NOW) })
  mock.db = makeDesignDb()
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  mock.db.expenses = [Object.assign(expense, { paid_by: P.olivia, amount: 200, base_currency_amount: 200, description: 'Chalet deposit' })]
  mock.db.expense_splits = [P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  const row = mock.db.settlements.find((s) => s.trip_id === D.japow)!
  const pay = (id: string, from: string, to: string, amount: number) => ({ ...row, id, from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', receipt_disputed_at: null, notes: null, settled_at: NOW, created_at: NOW, created_by: from })
  mock.db.settlements = [pay('w-reverse', P.olivia, P.priya, 40), pay('w-one', P.priya, P.olivia, 30), pay('w-two', P.priya, P.olivia, 30)]
  mock.currentUserId = P[who]
  mock.clock = NOW
  const session = sessionFor(mock.user(P[who]))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
  await page.goto(`${J}/money`)
}

async function openSum(page: Page) {
  await page.getByRole('button', { name: 'How this adds up' }).click()
  return page.getByRole('dialog', { name: 'How this adds up' })
}

test('person by person counts what is waiting, words it, and counts a look-alike once', async ({ page, mock }) => {
  await reverse(page, mock, 'priya')
  // 100 + 40 received and waiting - 30 sent and waiting (once)
  await expect(page.getByRole('heading', { name: 'You owe £110.00' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Before these, you owed £100.00. You sent Olivia £30.00, not confirmed yet. Olivia says they sent you £40.00, not confirmed yet.')
  await expect(page.locator('main')).toContainText('Two payments of £30.00 to Olivia look the same, so it\'s counted once until that\'s sorted out.')
  const sum = await openSum(page)
  await expect(sum).toContainText('With what\'s not confirmed yet')
  await sum.getByRole('button', { name: 'Between you and each person' }).click()
  await sum.getByRole('button', { name: /Olivia Harrington/ }).click()
  await expect(sum).toContainText(/You sent Olivia money\s*·?\s*not confirmed yet/)
  await expect(sum).toContainText(/Olivia says they sent you money\s*·?\s*not confirmed yet/)
  await expect(sum).toContainText('Two payments here look the same, so only one is in the sum.')
  await expect(sum).not.toContainText('not in these lines')
})

test('the other person confirms while the sum is open: the figure stays, only the words change', async ({ page, mock }) => {
  await reverse(page, mock, 'priya')
  const sum = await openSum(page)
  await expect(sum).toContainText('£110.00')
  Object.assign(mock.db.settlements.find((s) => s.id === 'w-one')!, { status: 'confirmed' })
  mock.db.settlements = mock.db.settlements.filter((s) => s.id !== 'w-two')
  await page.clock.fastForward('05:00')
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(sum).toContainText("You've paid back")
  await expect(sum).toContainText('You owe')
  await expect(sum).not.toContainText('You sent Olivia, not confirmed yet')
  await expect(sum).toContainText('£110.00')
})

test('archiving says the same figures, a payment confirmed by somebody else while the sheet is open included', async ({ page, mock }) => {
  await reverse(page, mock, 'olivia')
  await openTripMenuItem(page, 'Archive trip')
  const sheet = page.getByRole('dialog', { name: 'Archive this trip?' })
  await expect(sheet).toContainText('owes £110.00')
  await expect(sheet).toContainText('is owed £110.00')
  await expect(sheet).not.toContainText('not counted here')
  Object.assign(mock.db.settlements.find((s) => s.id === 'w-reverse')!, { status: 'confirmed' })
  await page.clock.fastForward('05:00')
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect(sheet).toContainText('owes £110.00')
})
