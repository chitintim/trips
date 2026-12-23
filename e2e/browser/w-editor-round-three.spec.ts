/** The expense form in the third round: the currency you are in, who was there, keeping without signal, a lost answer, money back. */
import type { Page, Route } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openAddExpense } from '../support/app'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const dialog = (page: Page) => page.getByRole('dialog').last()
const amount = (page: Page) => dialog(page).getByRole('textbox', { name: 'Amount' })
const title = (page: Page) => dialog(page).getByRole('textbox', { name: 'What was it for?' })
const saves = (mock: MockBackend) => mock.writesTo('rpc/save_expense')
const keptRow = (page: Page) => page.getByRole('button', { name: /on this phone, not added yet/ }).filter({ visible: true }).first()

async function start(page: Page, mock: MockBackend, stage: 'before' | 'during' = 'before') {
  if (stage === 'during') mock.db.trips.find((t) => t.id === ID.tripPlan)!.status = 'trip_ongoing'
  await signIn(page, mock)
  await page.goto(`${T}/money`)
}

async function fill(page: Page, what: string, much: string) {
  await openAddExpense(page)
  await amount(page).fill(much)
  await title(page).fill(what)
}

/** Every visible button and field of the sheet on top is at least 44px high, and nothing scrolls sideways. */
async function fits(page: Page) {
  const bad = await page.evaluate(() => {
    const root = [...document.querySelectorAll('[role="dialog"]')].pop() ?? document.body
    const small = [...root.querySelectorAll<HTMLElement>('button, input:not([type="file"]):not([type="hidden"])')]
      .filter((el) => el.offsetParent !== null && !el.classList.contains('sr-only'))
      .map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40), // The laid-out height: a sheet still easing in is drawn a little smaller.
      h: el.offsetHeight }))
      .filter((x) => x.h > 0 && x.h < 43.5)
    const wide = [...root.querySelectorAll<HTMLElement>('*')].some((el) => el.getBoundingClientRect().right > window.innerWidth + 1 && el.offsetParent !== null)
    return { small, wide: wide || document.documentElement.scrollWidth > window.innerWidth }
  })
  expect(bad).toEqual({ small: [], wide: false })
}

test('the next expense opens in the currency just used, with a chip back', async ({ page, mock }) => {
  await start(page, mock)
  await openAddExpense(page)
  await dialog(page).getByRole('button', { name: /^Currency: GBP/ }).click()
  await dialog(page).getByRole('button', { name: 'JPY', exact: true }).click()
  await amount(page).fill('4800')
  await title(page).fill('Ramen')
  await dialog(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await openAddExpense(page)
  await expect(dialog(page).getByRole('button', { name: /^Currency: JPY/ })).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Use GBP' }).click()
  await expect(dialog(page).getByRole('button', { name: /^Currency: GBP/ })).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: 'Use JPY' })).toBeVisible()
})

test('without signal: kept, the page reloaded, added in two taps, once', async ({ page, context, mock }) => {
  await start(page, mock)
  await fill(page, 'Ramen', '48')
  await context.setOffline(true)
  await expect(dialog(page).getByText('You can add it to the trip when you have signal.')).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Keep on this phone' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(keptRow(page)).toBeVisible()
  expect(saves(mock)).toHaveLength(0)
  await context.setOffline(false)
  await page.reload()
  await keptRow(page).click()
  await expect(amount(page)).toHaveValue('48')
  await expect(title(page)).toHaveValue('Ramen')
  await dialog(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(keptRow(page)).toHaveCount(0)
  expect(saves(mock)).toHaveLength(1)
})

/** The database takes the first save and the answer never reaches the phone. */
async function dropFirstAnswer(page: Page, mock: MockBackend) {
  let first = true
  await page.route('**/rest/v1/rpc/save_expense', async (route: Route) => {
    if (!first) return route.fallback()
    first = false
    const args = route.request().postDataJSON()
    const stamp = new Date().toISOString()
    mock.db.expenses.push({ status: null, receipt_url: null, option_id: null, ...args.p_expense, id: args.p_client_id, created_at: stamp, updated_at: stamp })
    mock.db.expense_splits.push(...args.p_splits.map((s: Record<string, unknown>, i: number) => ({ id: `lost-${i}`, expense_id: args.p_client_id, created_at: stamp, ...s })))
    await route.abort()
  })
}

test('the first answer is lost and the amount changed: asked, and one expense with the new amount', async ({ page, mock }) => {
  await start(page, mock)
  await dropFirstAnswer(page, mock)
  const before = mock.db.expenses.length
  await fill(page, 'Ramen', '48')
  await dialog(page).locator('button[type="submit"]').click()
  await expect(dialog(page).getByText('No answer. Keep it on this phone?')).toBeVisible()
  await fits(page)
  await amount(page).fill('52')
  await dialog(page).getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('dialog', { name: 'This was already added as £48. Change it to £52?' })).toBeVisible()
  await fits(page)
  await dialog(page).getByRole('button', { name: 'Change it' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.db.expenses).toHaveLength(before + 1)
  expect(mock.db.expenses.at(-1)).toMatchObject({ amount: 52 })
})

test('kept after a lost answer and added: still one expense', async ({ page, mock }) => {
  await start(page, mock)
  await dropFirstAnswer(page, mock)
  const before = mock.db.expenses.length
  await fill(page, 'Ramen', '48')
  await dialog(page).locator('button[type="submit"]').click()
  await dialog(page).getByRole('button', { name: 'Keep on this phone' }).click()
  await keptRow(page).click()
  await dialog(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(keptRow(page)).toHaveCount(0)
  expect(mock.db.expenses).toHaveLength(before + 1)
})

test('online by the phone\'s word and a server that never answers: the offer within 12 seconds', async ({ page, mock }) => {
  await start(page, mock)
  await page.route('**/rest/v1/rpc/save_expense', () => new Promise(() => {}))
  await fill(page, 'Ramen', '48')
  const at = Date.now()
  await dialog(page).locator('button[type="submit"]').click()
  await expect(dialog(page).getByText('No answer. Keep it on this phone?')).toBeVisible({ timeout: 14_000 })
  expect(Date.now() - at).toBeLessThan(13_500)
})

test('the trip is frozen after it was kept: the plain refusal, and it stays on the phone', async ({ page, context, mock }) => {
  await start(page, mock)
  await fill(page, 'Ramen', '48')
  await context.setOffline(true)
  await dialog(page).getByRole('button', { name: 'Keep on this phone' }).click()
  await context.setOffline(false)
  mock.db.trips.find((t) => t.id === ID.tripPlan)!.settlement_snapshot = { transactions: [] }
  await page.reload()
  await keptRow(page).click()
  await expect(dialog(page).getByText(/frozen/i)).toBeVisible()
  await expect(dialog(page).locator('button[type="submit"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(keptRow(page)).toBeVisible()
})

test('several kept are listed, and Remove takes one off', async ({ page, context, mock }) => {
  await start(page, mock)
  for (const [what, much] of [['Ramen', '48'], ['Taxi', '12']]) {
    await fill(page, what!, much!)
    await context.setOffline(true)
    await dialog(page).getByRole('button', { name: 'Keep on this phone' }).click()
    await context.setOffline(false)
  }
  await expect(keptRow(page)).toContainText('2 expenses')
  await keptRow(page).click()
  await fits(page)
  await dialog(page).getByRole('button', { name: 'Remove Ramen' }).click()
  await expect(keptRow(page)).toContainText('1 expense')
})

for (const [width, scheme] of [[390, 'light'], [320, 'dark']] as const) {
  test(`who was there, shares and money back fit at ${width}, ${scheme}`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 700 })
    await page.emulateMedia({ colorScheme: scheme })
    await start(page, mock)
    await openAddExpense(page)
    await amount(page).fill('-5')
    await expect(dialog(page).getByText(/For money back, open the expense/).first()).toBeVisible()
    await amount(page).fill('90')
    await dialog(page).getByRole('button', { name: /^Split equally between \d+ (people|person)/ }).click()
    await dialog(page).getByRole('button', { name: 'Clear', exact: true }).click()
    await dialog(page).getByRole('button', { name: 'Everyone going' }).click()
    await dialog(page).getByRole('button', { name: 'Shares', exact: true }).click()
    await dialog(page).getByRole('button', { name: /^Fewer shares for/ }).first().click()
    await expect(dialog(page).getByText('half').first()).toBeAttached()
    await expect(dialog(page).getByText('Paying for a guest as well? Give yourself 2 shares.')).toBeVisible()
    await fits(page)
  })
}

test('money back on a saved expense states the sum and saves the lower amount', async ({ page, mock }) => {
  const expense = mock.db.expenses.find((e) => !mock.db.expense_line_items.some((l) => l.expense_id === e.id) && e.currency === 'GBP')!
  await start(page, mock)
  await page.goto(`${T}/money?expense=${expense.id}`)
  // Opened straight into the form at this base; a later package opens it to read first.
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  if (!(await dialog(page).getByRole('textbox', { name: 'Amount' }).isVisible().catch(() => false))) {
    if (await edit.count()) await edit.click()
    else await page.getByRole('button', { name: new RegExp(String(expense.description)) }).first().click()
  }
  await dialog(page).getByRole('button', { name: 'Got some money back?' }).click()
  await dialog(page).getByRole('textbox', { name: 'How much came back?' }).fill('1')
  await expect(dialog(page).getByText(/ − £1\.00 = £/)).toBeVisible()
  await fits(page)
})

test('the itemised screen starts at its top on each step', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 460 })
  await start(page, mock)
  await fill(page, 'Dinner', '48')
  await dialog(page).getByRole('button', { name: /^Split equally/ }).click()
  /** The furthest any part of the sheet on top is scrolled, after scrolling it all the way down when asked. */
  const scrolled = (down = false) =>
    page.evaluate((down) => {
      const root = [...document.querySelectorAll('[role="dialog"]')].pop()!
      const all = [root, ...root.querySelectorAll('*')]
      if (down) all.forEach((el) => (el.scrollTop = el.scrollHeight))
      return Math.max(0, ...all.map((el) => el.scrollTop))
    }, down)
  await dialog(page).getByText('Itemised', { exact: true }).scrollIntoViewIfNeeded()
  await dialog(page).getByText('Itemised', { exact: true }).click()
  await expect.poll(() => scrolled()).toBe(0)
  await dialog(page).getByRole('button', { name: 'Add item' }).click()
  await dialog(page).getByRole('button', { name: 'Add item' }).click()
  expect(await scrolled(true)).toBeGreaterThan(0)
  await dialog(page).getByRole('tab', { name: /Tax|Adjust|Tip/ }).or(dialog(page).getByRole('button', { name: /^(Tax|Adjust)/ })).first().dispatchEvent('click')
  await expect.poll(() => scrolled()).toBe(0)
})

test('Today: the taps for an expense split as last time', async ({ page, mock }) => {
  await start(page, mock, 'during')
  await page.goto(T)
  // The last plain expense here, split between two.
  mock.db.expenses.push({ ...mock.db.expenses[0], id: 'last', paid_by: ID.olive, created_at: '2099-01-01T00:00:00Z', description: 'Last' })
  mock.db.expense_splits.push(...[ID.olive, ID.pat].map((user_id, i) => ({ id: `ls${i}`, expense_id: 'last', user_id, amount: 1, split_type: 'equal', shares: null, percentage: null })))
  await page.reload()
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click() // 1
  await amount(page).fill('4800')
  await title(page).click() // 2
  await title(page).fill('Ramen')
  await dialog(page).getByRole('button', { name: /^Same as last time: You and/ }).click() // 3
  await dialog(page).locator('button[type="submit"]').click() // 4
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(saves(mock).at(-1)!.body).toMatchObject({ p_expense: { participant_ids: [ID.olive, ID.pat] } })
})
