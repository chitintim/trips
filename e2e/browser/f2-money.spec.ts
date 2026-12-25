/**
 * Fix round 2, money: one card for payments that look the same, money owed only because of an unconfirmed payment is not asked for, the saved
 * copy stays on screen when a refresh fails, and the payee stays in view while there is something to pay with.
 */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const T = `/${ID.tripPlan}`
const J = `/${D.japow}`

const payment = (id: string, over: Record<string, unknown> = {}) => ({
  id, trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 5, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: 'Cash', recorded_adhoc: true,
  receipt_disputed_at: null, last_retracted_at: null, settled_at: new Date().toISOString(), created_at: new Date().toISOString(), created_by: ID.pat, ...over,
})
const FIRST = '00000000-0000-4000-9000-00000000f201'
const SECOND = '00000000-0000-4000-9000-00000000f202'

async function twice(page: Page, mock: MockBackend) {
  mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt)
  mock.db.settlements.push(payment(FIRST), payment(SECOND, { created_at: new Date(Date.now() + 1000).toISOString() }))
  await signIn(page, mock, 'organiser')
  await page.goto(`${T}/money`)
}

const card = (page: Page) => page.getByTestId('look-alike-card').filter({ visible: true }).last()
const written = (mock: MockBackend) =>
  mock.writes
    .filter((w) => /rpc\/(set_payment_status|dispute_payment)/.test(w.target))
    .map((w) => `${w.target.slice(4)} ${(w.body as { p_settlement_id: string }).p_settlement_id === FIRST ? 'first' : 'second'}`)

test('two payments that look the same are one card with three answers, on Money and on Settle up', async ({ page, mock }) => {
  await twice(page, mock)
  await expect(page.getByTestId('look-alike-card')).toHaveCount(1)
  await expect(card(page)).toContainText('Pat says they sent you £5.00, twice')
  await expect(card(page)).toContainText('The two look the same. Did you get one payment or two?')
  await expect(card(page).getByRole('button')).toHaveText(['Two arrived, £10.00 in all', 'Only one arrived', 'Neither has arrived'])
  await expect(page.getByRole('button', { name: 'Confirm received' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  await expect(sheet.getByTestId('look-alike-card')).toHaveCount(1)
  await expect(sheet.getByRole('button', { name: 'Confirm received' })).toHaveCount(0)
})

test('a link to either payment of the pair opens the card', async ({ page, mock }) => {
  await twice(page, mock)
  for (const id of [FIRST, SECOND]) {
    await page.goto(`${T}/money?open=payment:${id}`)
    await expect(page.getByRole('dialog', { name: 'Settle up' }).locator(`#settlement-${id}`)).toBeInViewport()
  }
})

test('"Only one arrived" confirms the first and says the second has not arrived', async ({ page, mock }) => {
  await twice(page, mock)
  await card(page).getByRole('button', { name: 'Only one arrived' }).dblclick()
  await expect.poll(() => written(mock)).toEqual(['set_payment_status first', 'dispute_payment second'])
  await expect(page.getByTestId('look-alike-card')).toHaveCount(0)
})

// Review 161 SHOULD-FIX 2 and 3: after an answer the keyboard is on something in view, and one message says what was recorded.
for (const [button, said] of [
  ['Two arrived, £10.00 in all', 'Recorded: two arrived'],
  ['Only one arrived', 'Recorded: only one arrived'],
  ['Neither has arrived', 'Recorded: neither has arrived'],
] as const) {
  test(`"${button}" by keyboard: the answer is said, and the focus stays in view`, async ({ page, mock }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await twice(page, mock)
    await card(page).getByRole('button', { name: button }).press('Enter')
    await expect(page.getByText(said)).toHaveCount(1)
    await expect(page.getByTestId('look-alike-card')).toHaveCount(0)
    await expect(page.locator(':focus')).toBeInViewport()
  })
}

test('the second write fails: it is said, what is true now is drawn, and a second tap does not repeat the first', async ({ page, mock }) => {
  await twice(page, mock)
  mock.override({ match: (t) => t === 'rpc/dispute_payment', status: 500, body: { message: 'boom' }, times: 1 })
  await card(page).getByRole('button', { name: 'Only one arrived' }).click()
  await expect(page.getByText("Couldn't save that")).toBeVisible()
  await expect(card(page)).toContainText('Received')
  await expect(card(page).getByRole('button', { name: 'Neither has arrived' })).toHaveCount(0)
  await card(page).getByRole('button', { name: 'Only one arrived' }).click()
  await expect(page.getByTestId('look-alike-card')).toHaveCount(0)
  expect(written(mock).filter((w) => w.startsWith('set_payment_status'))).toEqual(['set_payment_status first'])
})

test('the sender takes one of the two back while the card is open: the answer is refused and said', async ({ page, mock }) => {
  await twice(page, mock)
  await expect(card(page)).toBeVisible()
  Object.assign(mock.db.settlements.find((s) => s.id === FIRST)!, { status: 'suggested' })
  mock.override({ match: (t) => t === 'rpc/set_payment_status', status: 400, body: { code: 'P0001', message: 'That payment has changed since you opened it.' }, times: 1 })
  await card(page).getByRole('button', { name: 'Two arrived, £10.00 in all' }).click()
  await expect(page.getByText("Couldn't confirm payment")).toBeVisible()
  // only one is left waiting: the ordinary card
  await expect(page.getByTestId('look-alike-card')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Confirm received' })).toHaveCount(1)
  expect(mock.writesTo('rpc/set_payment_status')).toHaveLength(1)
})

/** Priya owes Olivia £100.00 and nothing else is on the trip, and Priya has sent `amount`, not confirmed. */
async function sentOn100(page: Page, mock: MockBackend, who: 'priya' | 'olivia', amount: number) {
  mock.db = makeDesignDb()
  mock.currentUserId = P[who]
  mock.clock = NOW
  await page.clock.setFixedTime(new Date(NOW))
  const session = sessionFor(mock.user(P[who]))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value]) => {
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    [STORAGE_KEY, JSON.stringify(session)]
  )
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  mock.db.expenses = [Object.assign(expense!, { paid_by: P.olivia, amount: 200, base_currency_amount: 200 })]
  mock.db.expense_splits = [P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense!.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  mock.db.settlements = [{ ...mock.db.settlements.find((s) => s.trip_id === D.japow)!, from_user_id: P.priya, to_user_id: P.olivia, amount, currency: 'GBP', status: 'marked_paid', receipt_disputed_at: null, notes: null, settled_at: NOW, created_at: NOW, created_by: P.priya }]
  await page.goto(`${J}/money`)
}

for (const who of ['priya', 'olivia'] as const) {
  test(`£150.00 sent on £100.00: ${who} is not offered the £50.00 until it is confirmed`, async ({ page, mock }) => {
    await sentOn100(page, mock, who, 150)
    await page.getByRole('button', { name: 'Settle up', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Settle up' })
    await expect(sheet).toContainText(who === 'priya' ? "You've sent £50.00 more than you owe" : 'Priya says they sent you £150.00')
    await expect(sheet.getByRole('button', { name: "I've paid this" })).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Record a payment', exact: true }).and(sheet.locator(':not([data-row] *)'))).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Send a reminder' })).toHaveCount(0)
    await expect(sheet.getByText('Who pays whom')).toHaveCount(0)
    await expect(sheet.getByRole('button', { name: 'Copy who pays whom' })).toHaveCount(0)
  })
}

test('part of it sent: the payee is told to answer that before reminding', async ({ page, mock }) => {
  await sentOn100(page, mock, 'olivia', 40)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  await expect(sheet).toContainText("Check Priya's £40.00 first.")
  await expect(sheet.getByRole('button', { name: 'Send a reminder' })).toHaveCount(0)
})

/** Every read fails from now on, and the screen is told to read again. */
async function refreshFails(page: Page, mock: MockBackend) {
  mock.override({ match: (t, m) => m === 'GET' && t.startsWith('rest/'), status: 500, body: { message: 'down' } })
  await page.clock.fastForward('10:00')
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(4000)
}

test('a refresh that fails leaves Money, Settle up and "What you paid and owe" on screen', async ({ page, mock }) => {
  test.slow()
  await page.clock.install()
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await expect(page.getByRole('button', { name: /Welcome dinner/ })).toBeVisible()
  await refreshFails(page, mock)
  await expect(page.getByRole('button', { name: /Welcome dinner/ })).toBeVisible()
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  await expect(sheet.getByRole('button', { name: 'My payment details' })).toBeVisible()
  await refreshFails(page, mock)
  await expect(sheet.getByRole('button', { name: 'My payment details' })).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'How this adds up' }).click()
  await page.getByRole('button', { name: 'By category and day' }).click()
  const mine = page.getByRole('dialog', { name: 'What you paid and owe' })
  await expect(mine.getByText(/Your share averages/)).toBeVisible()
  await refreshFails(page, mock)
  await expect(mine.getByText(/Your share averages/)).toBeVisible()
})

test('a refresh that fails leaves the payment details form as it is', async ({ page, context, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'My payment details' }).click()
  const form = page.getByRole('dialog', { name: "How you'd like to be paid" })
  await expect(form.getByLabel('Monzo.me username')).toBeVisible()
  mock.override({ match: (t) => t === 'rpc/get_payee_details' || t === 'rest/users', status: 500, body: { message: 'down' } })
  await context.setOffline(true)
  await context.setOffline(false)
  await page.waitForTimeout(3000)
  await expect(form.getByLabel('Monzo.me username')).toBeVisible()
  await expect(form.getByText("Your payment details couldn't be loaded.")).toHaveCount(0)
})

test('the payee and the amount stay in view while "I\'ve paid this" is', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 600 })
  await sentOn100(page, mock, 'priya', 100)
  mock.db.settlements = []
  mock.db.payment_handles = [{ user_id: P.olivia, handles: { monzo: 'olivia', paypal: 'olivia', revolut: 'olivia', uk_sort_code: '123456', uk_account_number: '12345678', uk_account_name: 'Olivia' }, added_at: '2026-01-01T10:00:00Z', changed_at: '2026-01-01T10:00:00Z' }]
  await page.reload()
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  const paid = sheet.getByRole('button', { name: "I've paid this" })
  // the ways to pay arrive after the row: wait, or what was scrolled to moves
  await expect(sheet.getByRole('link', { name: /with Monzo/ })).toBeVisible()
  await paid.evaluate((el) => el.scrollIntoView({ block: 'end' }))
  await expect(paid).toBeInViewport()
  const payee = sheet.locator('[data-payee]').first()
  await expect(payee.getByText(/£100\.00/)).toBeInViewport({ ratio: 1 })
  await expect(payee.getByText(/Olivia/)).toBeInViewport({ ratio: 1 })
})

test('"Add to this trip" refused because it was brought over meanwhile: the offers are read again and the reason is said', async ({ page, mock }) => {
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  const old = '00000000-0000-4000-9000-00000000e971'
  mock.db.expenses.push({ ...taxi, id: old, trip_id: ID.tripDone, paid_by: ID.olive, amount: 40, base_currency_amount: 40, participant_ids: [ID.pat] })
  mock.db.expense_splits.push({ ...mock.db.expense_splits.find((s) => s.expense_id === ID.expTaxi)!, id: '00000000-0000-4000-9000-00000000e972', expense_id: old, user_id: ID.pat, amount: 40, base_currency_amount: 40 })
  await signIn(page, mock, 'organiser')
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  await sheet.getByRole('button', { name: /Not settled on other trips/ }).click()
  const said = 'That balance has already been brought over. Remove it first to bring it over differently.'
  mock.override({ match: (t) => t === 'rpc/add_settlement_carryover', status: 400, body: { code: 'P0001', hint: 'already_carried', message: said } })
  // somebody else brought it over while this was open
  mock.db.settlement_carryovers.push({ id: '00000000-0000-4000-9000-00000000e973', trip_id: ID.tripPlan, source_trip_id: ID.tripDone, from_user_id: ID.pat, to_user_id: ID.olive, amount: 40, currency: 'GBP', created_by: ID.olive, created_at: new Date().toISOString() })
  await sheet.getByRole('button', { name: 'Add to this trip' }).click()
  await expect(page.getByText(said)).toBeVisible()
  await expect(sheet.getByRole('button', { name: /Not settled on other trips/ })).toHaveCount(0)
})

test('with no signal "Settle up" still opens', async ({ page, context, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await expect(page.getByRole('button', { name: 'Settle up', exact: true })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByRole('button', { name: 'Settle up', exact: true })).not.toHaveAttribute('aria-disabled', 'true')
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toBeVisible()
  await context.setOffline(false)
})

// Release 3 money review, S2: an old reminder's link to a payment, followed by somebody who now owes only because of money not yet confirmed.
test('an old payment link opens the confirm step for a held person, never "Mark as paid"', async ({ page, mock }) => {
  await sentOn100(page, mock, 'olivia', 150)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const row = '00000000-0000-4000-9000-00000000f203'
  Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: {} })
  mock.db.settlements.push({ ...mock.db.settlements[0]!, id: row, from_user_id: P.olivia, to_user_id: P.priya, amount: 50, status: 'suggested' })
  await page.goto(`${J}/money?open=payment:${row}`)
  await expect(page.getByText("Nothing to pay back until you've confirmed it.").first()).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Settle up' }).getByRole('button', { name: 'Confirm received' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Mark as paid' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Mark as paid' })).toHaveCount(0)
})
