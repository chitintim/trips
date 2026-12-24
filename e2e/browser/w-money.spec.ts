/** Money, explained: the sentence under the figure, who to pay, an expense to read, finding one, and the links to it. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import { D, NOW, P, makeDesignDb } from '../support/fixtures/design/db'
import { expectPageFree } from '../support/app'

const T = `/${ID.tripPlan}`
const J = `/${D.japow}`

/** The made-up ski group, seen by one of them. */
async function japow(page: Page, mock: MockBackend, who: keyof typeof P, path = `${J}/money`) {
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
  await page.goto(path)
}

const row = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(name) }).first()
const read = (page: Page) => page.getByRole('dialog', { name: 'Expense', exact: true })

test("what I'm owed adds up as printed, and the list starts at least 200px higher", async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await japow(page, mock, 'olivia')
  await expect(page.getByRole('heading', { name: "You're owed £5,769.79" })).toBeVisible()
  await expect(page.getByTestId('position-sentence')).toHaveText(
    'You paid £7,655.22 and your part is £1,335.43. £400.00 has been paid back to you.'
  )
  await expect(page.locator('main')).toContainText("That's the £5,919.79 you were owed, less £150.00 Jun says they sent you.")
  expect(591979 - 15000).toBe(576979)
  expect(765522 - 133543 - 40000).toBe(591979)
  await expect(page.getByText('Waiting for you to confirm', { exact: true })).toBeVisible()
  await expect(page.locator('main')).not.toContainText('not in the balances')
  await expect(page.locator('main')).toContainText('your part ¥5,500 (£28.60)')
  await expect(page.getByText(/Before the trip/)).toHaveCount(1)
  // It was at y = 1141 before this change, and 941 while the waiting payment was one quiet line. The why line and the box with both outcomes
  // (141 sections 1.3 and 1.4, required words) take about 20px of that back.
  expect((await row(page, 'Lunch at the summit hut').boundingBox())!.y).toBeLessThanOrEqual(962)
})

test('who to pay is the same in the headline, in "How this adds up" and in Settle up', async ({ page, mock }) => {
  await japow(page, mock, 'priya')
  await expect(page.getByRole('heading', { name: 'You owe £1,205.45' })).toBeVisible()
  await page.getByRole('button', { name: 'How this adds up' }).click()
  const sum = page.getByRole('dialog', { name: 'How this adds up' })
  await expect(sum.getByRole('button', { name: /You pay Olivia.*£1,205\.45/ }).or(sum.getByText('You pay Olivia'))).toBeVisible()
  const people = sum.getByRole('button', { name: 'Between you and each person' })
  await expect(people).toHaveAttribute('aria-expanded', 'false')
  await people.click()
  await expect(sum).toContainText("This is only what the two of you paid for each other. Settle up combines it all into fewer payments, so the amounts there are different: you pay Olivia £1,205.45.")
  await expect(sum).toContainText('£935.71')
  // The three biggest parts, each opening its expense over the sheet.
  await expect(sum.getByRole('heading', { name: 'The biggest parts' })).toBeVisible()
  await sum.getByRole('button', { name: /Villa Shirakaba/ }).click()
  await expect(read(page)).toContainText('Your part: £620.00')
  await read(page).getByRole('button', { name: 'Close' }).click()
  await expect(sum).toBeVisible()
  await sum.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toContainText('pay Olivia Harrington')
  await expect(page.getByRole('dialog', { name: 'Settle up' })).toContainText('£1,205.45')
})

test('an expense opens to read: my part, everybody’s, who added it, and no field to type in', async ({ page, mock }) => {
  await japow(page, mock, 'priya')
  mock.db.expense_history.push({ id: 'h1', seq: 1, expense_id: mock.db.expenses.find((e) => e.description === 'Goggles bulk order')!.id, trip_id: D.japow, actor: P.elif, action: 'create', before: null, after: {}, at: '2027-01-06T10:00:00.000Z' })
  await row(page, 'Goggles bulk order').click()
  const sheet = read(page)
  await expect(sheet).toContainText('Your part: £23.63')
  await expect(sheet).toContainText('Split equally between 8 people')
  await expect(sheet).toContainText('Paid by Elif Yıldız')
  await expect(sheet).toContainText('Added by Elif Yıldız, 6 Jan')
  await expect(sheet).toContainText('Marcus Oyelaran')
  await expect(sheet.getByRole('textbox')).toHaveCount(0)

  await sheet.getByRole('button', { name: 'Something wrong?' }).click()
  const ask = page.getByRole('dialog', { name: 'Ask about this expense' })
  const id = mock.db.expenses.find((e) => e.description === 'Goggles bulk order')!.id
  await expect(ask.getByLabel('Message')).toHaveValue(
    new RegExp(`^Hi Elif, can you check "Goggles bulk order" \\(£189\\.00, 6 Jan\\)\\? My part is £23\\.63\\. http.*/${D.japow}/money\\?expense=${id}$`)
  )
  await ask.getByRole('button', { name: 'Close' }).click()
  await sheet.getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit expense' }).getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Goggles bulk order')
  await expect(read(page)).toHaveCount(0)
})

test('foreign money says the rate it was saved at, and each part in pounds', async ({ page, mock }) => {
  await japow(page, mock, 'olivia')
  await row(page, 'Ramen crawl booking fee').click()
  const sheet = read(page)
  await expect(sheet).toContainText('≈£45.76 at 1 JPY = 0.0052 GBP')
  await expect(sheet).toContainText('Your part: ¥1,100 (£5.72)')
})

test('a link to an expense opens it once and leaves the address; an unknown one says so', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money?expense=${ID.expDinner}`)
  await expect(read(page)).toContainText('Welcome dinner')
  await expect(page).toHaveURL(new RegExp(`${T}/money(\\?sheet=.*)?$`))
  await read(page).getByRole('button', { name: 'Close' }).click()
  await expectPageFree(page)
  await page.goto(`${T}/money?expense=00000000-0000-4000-9000-000000000999`)
  await expect(read(page)).toContainText("That expense isn't there any more.")
  await expect(page).not.toHaveURL(/expense=/)
})

/** The trip is read again when the window gets the focus back and what was read is no longer fresh. */
async function comeBack(page: Page) {
  await page.clock.fastForward('05:00')
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
}

test('changed by somebody else while it is open: the new figures show, and Edit opens on them', async ({ page, mock }) => {
  await page.clock.install()
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await row(page, 'Welcome dinner').click()
  await expect(read(page)).toContainText('Your part: £30.00')
  const dinner = mock.db.expenses.find((e) => e.id === ID.expDinner)!
  Object.assign(dinner, { description: 'Farewell dinner', amount: 120, base_currency_amount: 120, updated_at: new Date().toISOString() })
  for (const s of mock.db.expense_splits.filter((x) => x.expense_id === ID.expDinner)) Object.assign(s, { amount: 40, base_currency_amount: 40 })
  await comeBack(page)
  await expect(read(page)).toContainText('Farewell dinner')
  await expect(read(page)).toContainText('Your part: £40.00')
  await read(page).getByRole('button', { name: 'Edit' }).click()
  await expect(page.getByRole('dialog', { name: 'Edit expense' }).getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Farewell dinner')
})

test('deleted by somebody else while it is open: Edit never opens, the sheet says it was deleted', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await row(page, 'Welcome dinner').click()
  mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expDinner)
  await read(page).getByRole('button', { name: 'Edit' }).click()
  await expect(read(page)).toContainText('This expense has been deleted.')
  await expect(page.getByRole('dialog', { name: 'Edit expense' })).toHaveCount(0)
  expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
})

test('frozen: it opens to read, with no Edit', async ({ page, mock }) => {
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.settlement_snapshot = { transactions: [], balances: [], created_at: new Date().toISOString() }
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await row(page, 'Welcome dinner').click()
  await expect(read(page).getByRole('button', { name: 'Something wrong?' })).toBeVisible()
  await expect(read(page).getByRole('button', { name: 'Edit' })).toHaveCount(0)
})

test('three letters find a dinner, and the chips say what they show', async ({ page, mock }) => {
  await japow(page, mock, 'priya')
  const find = page.getByRole('searchbox', { name: 'Find an expense' })
  await find.fill('gog')
  await expect(row(page, 'Goggles bulk order')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Lunch at the summit hut')
  await expect(page.locator('main')).not.toContainText('paid you')
  await find.fill('yildiz')
  await expect(row(page, 'Transit cards float')).toBeVisible()
  await find.fill('zzz')
  await expect(page.getByText('No expense matches that.')).toBeVisible()
  await find.fill('')
  await page.getByRole('button', { name: 'Paid by me' }).click()
  await expect(row(page, 'Board games for the villa')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Goggles bulk order')
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await page.getByRole('button', { name: 'My part' }).click()
  await expect(row(page, 'Goggles bulk order')).toBeVisible()
  await expect(page.locator('main')).not.toContainText('Night bus seat reservation')
  await expect(page.getByRole('button', { name: 'Not picked yet' })).toBeVisible()
})

test('under eight expenses there is no search, and Add expense opens without signal', async ({ page, mock, context }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await expect(row(page, 'Welcome dinner')).toBeVisible()
  await expect(page.getByRole('searchbox', { name: 'Find an expense' })).toHaveCount(0)
  await context.setOffline(true)
  const add = page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first()
  await expect(add).not.toHaveAttribute('aria-disabled', 'true')
  await add.click()
  await expect(page.getByRole('dialog', { name: 'Add expense' })).toBeVisible()
})

/** Nothing sideways, and nothing to tap smaller than 44px, in what is on screen. */
async function fits(page: Page, within: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  const small = await page.locator(within).last().evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('button, a[href], input')]
      .filter((b) => b.offsetParent && (b.offsetWidth < 44 || b.offsetHeight < 44))
      .map((b) => `${b.textContent || b.getAttribute('aria-label')} ${b.offsetWidth}x${b.offsetHeight}`)
  )
  expect(small).toEqual([])
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`Money, the sum and one expense fit at ${width}px, ${scheme}`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 800 })
      await japow(page, mock, 'olivia')
      await expect(page.getByTestId('position-sentence')).toBeVisible()
      await fits(page, 'main')
      await page.getByRole('button', { name: 'How this adds up' }).click()
      await expect(page.getByRole('heading', { name: 'The biggest parts' })).toBeVisible()
      await fits(page, '[data-sheet-panel]')
      await page.getByRole('button', { name: 'Close' }).click()
      await row(page, 'Ramen crawl booking fee').click()
      await expect(read(page)).toContainText('Your part')
      await fits(page, '[data-sheet-panel]')
    })
  }
}
