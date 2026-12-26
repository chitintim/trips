/**
 * One gate on asking to pay. After a freeze, a payer on hold over their own doubled payment was still asked: "Pay" on Today, a to-do, and a link in
 * the reminder email that opened a working "Mark as paid" (review 172 M1). Before a freeze, three places still invited somebody on hold to pay (S1).
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const J = `/${D.japow}`
const LISTED = '00000000-0000-4000-9000-00000000f301'
const AFTER = '2027-02-20T09:00:00.000Z'
const OWN = /Your two £10\.00 payments to Priya( \w+)? look the same, so hold off paying\. Priya( \w+)? sorts that out, and there.s nothing for you to do until then\./
const THEIRS = /Tom( \w+)?.s two £40\.00 payments to Priya( \w+)? look the same, so hold off paying\. Priya( \w+)? sorts that out, and there.s nothing for you to do until then\./

async function signIn(page: Page, mock: MockBackend, clock: string) {
  mock.db = makeDesignDb()
  mock.currentUserId = P.olivia
  mock.clock = clock
  await page.clock.setFixedTime(new Date(clock))
  const session = sessionFor(mock.user(P.olivia))
  session.expires_at = Math.floor(Date.parse(clock) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key!, value!)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
}

/** One cost: `payer` paid it for the people in `shares`. Payments as given; nothing carried from another trip. */
function money(mock: MockBackend, payer: string, shares: Array<[string, number]>, payments: Array<[string, string, string, number, string]>, frozen: boolean) {
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  const total = shares.reduce((sum, [, n]) => sum + n, 0)
  mock.db.expenses = [Object.assign(expense!, { paid_by: payer, amount: total, base_currency_amount: total })]
  mock.db.expense_splits = shares.map(([user_id, n], i) => ({ id: `split-${i}`, expense_id: expense!.id, user_id, amount: n, base_currency_amount: n, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: frozen ? {} : null })
  const base = { ...mock.db.settlements.find((s) => s.trip_id === D.japow)!, currency: 'GBP', receipt_disputed_at: null, notes: null, payment_method: null }
  mock.db.settlements = payments.map(([id, from_user_id, to_user_id, amount, status], i) => ({ ...base, id, from_user_id, to_user_id, amount, status, created_by: from_user_id, created_at: `2027-01-08T0${i}:00:00.000Z`, settled_at: status === 'suggested' ? null : NOW }))
}

/** Frozen: Olivia is listed to pay Priya £100.00, and has written a £10.00 payment to Priya down twice. */
const own = (mock: MockBackend) =>
  money(mock, P.priya, [[P.olivia, 100], [P.priya, 100]], [
    [LISTED, P.olivia, P.priya, 100, 'suggested'],
    ['00000000-0000-4000-9000-00000000f302', P.olivia, P.priya, 10, 'marked_paid'],
    ['00000000-0000-4000-9000-00000000f303', P.olivia, P.priya, 10, 'marked_paid'],
  ], true)

/** Not frozen: Olivia owes Priya £60.00. Tom owed £40.00 and has written it down twice: if both arrived, Priya is owed less and Olivia pays Tom too. */
const theirs = (mock: MockBackend) =>
  money(mock, P.priya, [[P.olivia, 60], [P.tom, 40], [P.priya, 60]], [
    ['00000000-0000-4000-9000-00000000f304', P.tom, P.priya, 40, 'marked_paid'],
    ['00000000-0000-4000-9000-00000000f305', P.tom, P.priya, 40, 'marked_paid'],
  ], false)

const main = (page: Page) => page.locator('main')
const settle = (page: Page) => page.getByRole('dialog', { name: 'Settle up' })

test.describe('after a freeze, on hold over your own payment sent twice (review 172 M1)', () => {
  test.beforeEach(async ({ page, mock }) => {
    await signIn(page, mock, NOW)
    own(mock)
  })

  test('Today: no "Pay", no pay to-do and none counted, and it says whose payment is being checked', async ({ page }) => {
    await page.goto(J)
    await expect(main(page)).toContainText(OWN, { timeout: 20_000 })
    await expect(main(page)).not.toContainText(/Pay Priya|You can pay now/)
    await expect(main(page).getByRole('button', { name: /^Pay\b|^Settle up$/ })).toHaveCount(0)
    await page.goto(`${J}?sheet=todos`)
    await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('dialog').first()).not.toContainText(/Pay Priya/)
  })

  test('the link in a reminder email lands on why, with no "Mark as paid"', async ({ page, mock }) => {
    await page.goto(`${J}/money?open=payment:${LISTED}`)
    await expect(settle(page)).toContainText(OWN, { timeout: 20_000 })
    await expect(page.getByRole('button', { name: /Mark as paid|Mark paid/ })).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: 'Mark as paid' })).toHaveCount(0)
    expect(mock.writes.filter((w) => w.target === 'rpc/set_payment_status')).toEqual([])
  })

  test('Settle up says hold off and offers no way to pay', async ({ page }) => {
    await page.goto(`${J}/money?open=settle`)
    await expect(settle(page)).toContainText(OWN, { timeout: 20_000 })
    await expect(settle(page).getByRole('button', { name: /Mark paid|I.ve paid this/ })).toHaveCount(0)
    await expect(settle(page).getByTestId('pay-options')).toHaveCount(0)
  })

  test('with no doubled payment they are asked, as ever: Today and the link', async ({ page, mock }) => {
    mock.db.settlements = mock.db.settlements.slice(0, 1)
    await page.goto(J)
    await expect(main(page)).toContainText('Pay Priya £100.00', { timeout: 20_000 })
    await page.goto(`${J}/money?open=payment:${LISTED}`)
    await expect(page.getByRole('dialog', { name: 'Mark as paid' }).getByRole('button', { name: 'Mark as paid' })).toBeVisible({ timeout: 20_000 })
  })
})

test.describe('on hold because of somebody else’s payment sent twice (review 172 S1, S2)', () => {
  test('Money’s header says whose payment and does not ask them to settle up', async ({ page, mock }) => {
    await signIn(page, mock, AFTER)
    theirs(mock)
    await page.goto(`${J}/money`)
    await expect(main(page)).toContainText(THEIRS, { timeout: 20_000 })
    await expect(main(page)).not.toContainText(/Settle up while everyone remembers/)
  })

  test('Today on a finished trip says the same, with no "Settle up" button', async ({ page, mock }) => {
    await signIn(page, mock, AFTER)
    theirs(mock)
    await page.goto(J)
    const card = page.getByTestId('settle-status-card')
    await expect(card).toContainText(THEIRS, { timeout: 20_000 })
    await expect(card.getByRole('button', { name: 'Settle up' })).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Open Money' })).toBeVisible()
  })

  test('"Record a payment" is not filled in, offers no pay buttons and says why', async ({ page, mock }) => {
    await signIn(page, mock, AFTER)
    theirs(mock)
    await page.goto(`${J}/money`)
    await expect(main(page)).toContainText(THEIRS, { timeout: 20_000 })
    await main(page).getByRole('button', { name: 'Record a payment' }).click()
    const sheet = page.getByRole('dialog', { name: 'Record a payment' })
    await expect(sheet.getByLabel('Amount (GBP)')).toHaveValue('')
    await expect(sheet).toContainText(THEIRS)
    await expect(sheet).not.toContainText(/Record that I paid Priya £/)
    await expect(sheet.getByTestId('pay-options')).toHaveCount(0)
  })
})
