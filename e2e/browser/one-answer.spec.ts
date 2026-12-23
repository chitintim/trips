/**
 * One debt, said the same wherever it is said: Money's headline, "How this adds up", Settle up, Today (on the trip and after it). The reverse
 * direction of a waiting payment is a known fault (review/115 section 1), held in src/lib/cost/samePosition.test.ts.
 * Trip cards carry counts, not amounts, so there is no figure on them to disagree.
 */
import type { Page } from '@playwright/test'
import { test, expect, ID } from '../support/test'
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

async function moneySays(page: Page, headline: string, amount: string, settle: string) {
  await page.goto(`${J}/money`)
  await expect(page.getByRole('heading', { name: headline })).toBeVisible()
  await page.getByRole('button', { name: 'How this adds up' }).click()
  const sum = page.getByRole('dialog', { name: 'How this adds up' })
  await expect(sum).toContainText(amount)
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
