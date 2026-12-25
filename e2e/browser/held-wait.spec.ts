/**
 * Whether somebody is held (they owe only because of money not yet confirmed) is not known until the trip's money has been read, the balances carried from
 * other trips included. Until then nobody is asked to pay: not by the link in a reminder email, not by Today (review 171 M1).
 */
import type { Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const J = `/${D.japow}`
const ROW = '00000000-0000-4000-9000-00000000f203'
const READS = ['settlement_carryovers', 'settlements', 'expenses', 'trip_participants'] as const
/** Asking words: a button that pays or writes a payment down, or a line naming what to pay. */
const ASK = /Mark as paid|Mark paid|I['’]ve paid this|^Pay |Yes, mark as paid/

/** Frozen. `held`: Olivia is listed to pay Priya £50.00 only because Priya's £150.00 to her is not confirmed. Else Olivia simply owes Priya £100.00. */
async function start(page: Page, mock: MockBackend, held: boolean) {
  mock.db = makeDesignDb()
  mock.currentUserId = P.olivia
  mock.clock = NOW
  await page.clock.setFixedTime(new Date(NOW))
  const session = sessionFor(mock.user(P.olivia))
  session.expires_at = Math.floor(Date.parse(NOW) / 1000) + 86_400
  await page.addInitScript(
    ([key, value, ask]) => {
      window.localStorage.setItem(key!, value!)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
      // every asking word that is ever on the screen, however briefly
      const words = new RegExp(ask!)
      const seen: string[] = ((window as unknown as { asked: string[] }).asked = [])
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('button, a, [data-row], p, h2')) {
          const text = (el.textContent ?? '').trim()
          if (words.test(text)) seen.push(text)
        }
      }).observe(document, { subtree: true, childList: true, characterData: true })
    },
    [STORAGE_KEY, JSON.stringify(session), ASK.source]
  )
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  const payer = held ? P.olivia : P.priya
  mock.db.expenses = [Object.assign(expense!, { paid_by: payer, amount: 200, base_currency_amount: 200 })]
  mock.db.expense_splits = [P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: expense!.id, user_id, amount: 100, base_currency_amount: 100, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: {} })
  const base = { ...mock.db.settlements.find((s) => s.trip_id === D.japow)!, currency: 'GBP', receipt_disputed_at: null, notes: null, settled_at: NOW, created_at: NOW }
  const listed = { ...base, id: ROW, from_user_id: P.olivia, to_user_id: P.priya, amount: held ? 50 : 100, status: 'suggested', created_by: P.olivia }
  mock.db.settlements = held
    ? [{ ...base, id: '00000000-0000-4000-9000-00000000f204', from_user_id: P.priya, to_user_id: P.olivia, amount: 150, status: 'marked_paid', created_by: P.priya }, listed]
    : [listed]
}

/** A screen or a card says it could not load; without the people, the whole trip does, in its own words. */
const SAID = /Couldn.t load|on our side|went wrong/
const asked = (page: Page) => page.evaluate(() => [...new Set((window as unknown as { asked: string[] }).asked)])
const slow = (mock: MockBackend, read: string) => mock.override({ match: (t) => t === `rest/${read}`, delay: 3_000 })
const broken = (mock: MockBackend, read: string) => {
  mock.override({ match: (t) => t === `rest/${read}`, status: 500, body: { message: 'down' } })
  return () => (mock.overrides = mock.overrides.filter((o) => o.status !== 500))
}
const confirmStep = (page: Page) => page.getByRole('dialog', { name: 'Settle up' }).getByRole('button', { name: 'Confirm received' })

for (const read of READS) {
  test(`the email's link, ${read} slow: a held person is never offered a pay button, and ends on the confirm step`, async ({ page, mock }) => {
    await start(page, mock, true)
    slow(mock, read)
    await page.goto(`${J}/money?open=payment:${ROW}`)
    await expect(confirmStep(page)).toBeVisible({ timeout: 20_000 })
    expect(await asked(page)).toEqual([])
    expect(mock.writes.filter((w) => w.target === 'rpc/set_payment_status')).toEqual([])
  })

  test(`the email's link, ${read} failing: it says so with a way to try again, and no pay button`, async ({ page, mock }) => {
    await start(page, mock, true)
    const mend = broken(mock, read)
    await page.goto(`${J}/money?open=payment:${ROW}`)
    const again = page.getByRole('button', { name: 'Try again' }).last()
    await expect(again).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(SAID).last()).toBeVisible()
    expect(await asked(page)).toEqual([])
    mend()
    await again.click()
    await expect(confirmStep(page)).toBeVisible({ timeout: 20_000 })
    expect(await asked(page)).toEqual([])
  })

  test(`Today, ${read} slow: a held person is never shown "Pay"`, async ({ page, mock }) => {
    await start(page, mock, true)
    slow(mock, read)
    await page.goto(J)
    await expect(page.locator('main')).toContainText('Nothing to pay back until', { timeout: 20_000 })
    await page.waitForTimeout(1_000)
    expect(await asked(page)).toEqual([])
  })

  test(`Today, ${read} failing: no "Pay", and it says it could not load`, async ({ page, mock }) => {
    await start(page, mock, true)
    broken(mock, read)
    await page.goto(J)
    await expect(page.getByText(SAID).first()).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(1_000)
    expect(await asked(page)).toEqual([])
  })
}

test('somebody who is not held is still asked, once it is known: Today and the link', async ({ page, mock }) => {
  await start(page, mock, false)
  slow(mock, 'settlement_carryovers')
  await page.goto(J)
  await expect(page.locator('main')).toContainText('Pay Priya £100.00', { timeout: 20_000 })
  await page.goto(`${J}/money?open=payment:${ROW}`)
  await expect(page.getByRole('dialog', { name: 'Mark as paid' }).getByRole('button', { name: 'Mark as paid' })).toBeVisible({ timeout: 20_000 })
})

test('somebody who is not held, the read failing and then working: the link ends on "Mark as paid"', async ({ page, mock }) => {
  await start(page, mock, false)
  const mend = broken(mock, 'settlement_carryovers')
  await page.goto(`${J}/money?open=payment:${ROW}`)
  const again = page.getByRole('button', { name: 'Try again' }).last()
  await expect(again).toBeVisible({ timeout: 20_000 })
  mend()
  await again.click()
  await expect(page.getByRole('dialog', { name: 'Mark as paid' }).getByRole('button', { name: 'Mark as paid' })).toBeVisible({ timeout: 20_000 })
})

// Review 171 S1: a read that matters only to the figures does not take the expenses away with it.
test('Money with the carried balances unread: the expenses that loaded, no figure, no pay button, and "Try again" brings them back', async ({ page, mock }) => {
  await start(page, mock, false)
  // not frozen, so that expenses can still be added
  Object.assign(mock.db.trips.find((t) => t.id === D.japow)!, { settlement_snapshot: null })
  mock.db.settlements = []
  const mend = broken(mock, 'settlement_carryovers')
  await page.goto(`${J}/money`)
  const main = page.locator('main')
  await expect(main).toContainText("Couldn't load the balances from other trips", { timeout: 20_000 })
  await expect(main).toContainText(mock.db.expenses.find((e) => e.trip_id === D.japow)!.description as string)
  await expect(main.getByRole('button', { name: 'Add expense' })).toBeVisible()
  await expect(main.getByRole('button', { name: /Settle up|Record a payment/ })).toHaveCount(0)
  await expect(main).not.toContainText(/You owe|You're owed|All square|Couldn't load expenses/)
  mend()
  await main.getByRole('button', { name: 'Try again' }).click()
  await expect(main).toContainText('You owe', { timeout: 20_000 })
  await expect(main.getByRole('button', { name: 'Settle up', exact: true })).toBeVisible()
})
