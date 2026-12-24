/**
 * One debt, said the same wherever it is said: Money's headline, "How this adds up", Settle up, Today (on the trip and after it). Also with a
 * payment waiting in the other direction, and with one larger than the debt (review 115 section 1), for both people.
 * Trip cards carry counts, not amounts, so there is no figure on them to disagree.
 */
import type { Locator, Page } from '@playwright/test'
import { test, expect } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'

const J = `/${D.japow}`
const DAY = 86_400_000
const on = (days: number) => new Date(Date.parse(NOW) + days * DAY).toISOString().slice(0, 10)

async function japow(page: Page, mock: MockBackend, who: keyof typeof P, when: 'during' | 'after') {
  mock.db = makeDesignDb()
  Object.assign(
    mock.db.trips.find((t) => t.id === D.japow)!,
    when === 'during' ? { status: 'trip_ongoing', start_date: on(-2), end_date: on(5) } : { status: 'trip_completed', start_date: on(-12), end_date: on(-5) }
  )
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
}

/** "How this adds up", read as printed: each sum's rows added and taken away with their own signs give its last row. Answers the last total. */
async function printedSums(sum: Locator): Promise<{ label: string; amount: string }> {
  const sums = await sum.locator('section ul').evaluateAll((lists) =>
    lists.map((ul) =>
      [...ul.children].map((li) => {
        const cells = li.querySelectorAll(':scope > span')
        return { label: cells[0]!.textContent ?? '', sign: (cells[1]!.textContent ?? '').trim(), amount: (cells[3]!.textContent ?? '').trim() }
      })
    )
  )
  expect(sums.length).toBeGreaterThan(0)
  const pence = (amount: string) => Math.round(Number(amount.replace(/[^0-9.]/g, '')) * 100)
  for (const rows of sums) {
    const last = rows[rows.length - 1]!
    const total = rows.slice(0, -1).reduce((t, r) => t + (r.sign === '\u2212' ? -pence(r.amount) : pence(r.amount)), 0)
    expect(last.sign).toBe('=')
    expect(total, JSON.stringify(rows)).toBe(pence(last.amount))
  }
  const rows = sums[sums.length - 1]!
  return rows[rows.length - 1]!
}

async function moneySays(page: Page, headline: string, amount: string, settle: string) {
  await page.goto(`${J}/money`)
  await expect(page.getByRole('heading', { name: headline })).toBeVisible()
  await page.getByRole('button', { name: 'How this adds up' }).click()
  const sum = page.getByRole('dialog', { name: 'How this adds up' })
  await expect(sum).toContainText(amount)
  const total = await printedSums(sum)
  expect(total.amount).toBe(amount)
  // the total is the headline's: the same side of the debt
  expect(headline.includes('says they sent you') ? 'Would go back' : headline.startsWith('You owe') ? 'You owe' : headline.startsWith("You're owed") ? "You're owed" : 'More than you owed').toBe(total.label)
  await sum.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Settle up' })
  await expect(sheet).toContainText(settle)
  await expect(sheet).toContainText(amount)
}

test('somebody who owes: Money, the sum, Settle up and Today on the trip', async ({ page, mock }) => {
  await japow(page, mock, 'priya', 'during')
  await moneySays(page, 'You owe £1,205.45', '£1,205.45', 'pay Olivia Harrington')
  await page.goto(J)
  await expect(page.getByRole('button', { name: /You owe £1,205\.45 to Olivia/ })).toBeVisible()
})

test('somebody who owes: Today after the trip', async ({ page, mock }) => {
  await japow(page, mock, 'priya', 'after')
  await page.goto(J)
  const card = page.getByTestId('settle-status-card')
  await expect(card).toContainText('You owe')
  await expect(card).toContainText('£1,205.45')
})

test('somebody who is owed: Money, the sum, Settle up and Today', async ({ page, mock }) => {
  await japow(page, mock, 'olivia', 'after')
  await moneySays(page, "You're owed £5,769.79", '£5,769.79', 'pays you')
  await page.goto(J)
  const card = page.getByTestId('settle-status-card')
  await expect(card).toContainText("You're owed")
  await expect(card).toContainText('£5,769.79')
})

/** Priya owes Olivia £100.00 and nothing else is on the trip, then one payment that nobody has confirmed. */
async function debtOf100(page: Page, mock: MockBackend, who: 'priya' | 'olivia', from: 'priya' | 'olivia', amount: number, when: 'during' | 'after') {
  await japow(page, mock, who, when)
  const [expense] = mock.db.expenses.filter((e) => e.trip_id === D.japow && e.currency === 'GBP' && !e.ai_parsed)
  const id = expense.id
  mock.db.expenses = [Object.assign(expense, { paid_by: P.olivia, amount: 200, base_currency_amount: 200, description: 'Chalet deposit' })]
  mock.db.expense_splits = [P.olivia, P.priya].map((user_id, i) => ({ id: `split-${i}`, expense_id: id, user_id, amount: 100, base_currency_amount: 100, percentage: null, split_type: 'equal' }))
  mock.db.expense_line_items = []
  mock.db.expense_item_claims = []
  mock.db.settlement_carryovers = []
  const to = from === 'priya' ? 'olivia' : 'priya'
  mock.db.settlements = [{ ...mock.db.settlements.find((s) => s.trip_id === D.japow)!, from_user_id: P[from], to_user_id: P[to], amount, currency: 'GBP', status: 'marked_paid', receipt_disputed_at: null, notes: null, settled_at: NOW, created_at: NOW, created_by: P[from] }]
}

const WAITING = [
  {
    name: 'a payment waiting the other way (Olivia sent Priya £40.00)', from: 'olivia', sent: 40, figure: '£140.00',
    priya: 'You owe £140.00', olivia: "You're owed £140.00",
  },
  {
    name: 'a payment larger than the debt (Priya sent £150.00)', from: 'priya', sent: 150, figure: '£50.00',
    // Olivia is held: she is told what there is to confirm, and the sum's result is what would go back
    priya: "You've sent £50.00 more than you owe", olivia: 'Priya says they sent you £150.00',
  },
] as const

for (const c of WAITING) {
  for (const who of ['priya', 'olivia'] as const) {
    test(`${c.name}: ${who} reads ${c.figure} on Money, the sum and Settle up`, async ({ page, mock }) => {
      await debtOf100(page, mock, who, c.from, c.sent, 'during')
      await moneySays(page, c[who], c.figure, who === 'priya' ? 'Olivia' : 'Priya')
    })

    test(`${c.name}: ${who} reads ${c.figure} on Today, on the trip and after it`, async ({ page, mock }) => {
      await debtOf100(page, mock, who, c.from, c.sent, 'during')
      await page.goto(J)
      await expect(page.locator('main')).toContainText(c.figure)
      await debtOf100(page, mock, who, c.from, c.sent, 'after')
      await page.goto(J)
      await expect(page.getByTestId('settle-status-card')).toContainText(c.figure)
    })
  }
}
