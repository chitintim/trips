/**
 * Fix round, money area: a kept expense can always be read and removed, with Undo by keyboard; a three-decimal trip is read but not settled; large text cuts
 * nothing off; and the keyboard is never dropped on the page after what it just used has gone.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import { openAddExpense } from '../support/app'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const trip = (mock: MockBackend) => mock.db.trips.find((t) => t.id === ID.tripPlan)!
const dialog = (page: Page) => page.getByRole('dialog').last()
const keptRow = (page: Page) => page.getByRole('button', { name: /on this phone, not added yet/ }).filter({ visible: true }).first()
const saves = (mock: MockBackend) => mock.writesTo('rpc/save_expense')

async function keep(page: Page, mock: MockBackend, ...what: string[]) {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  for (const name of what) {
    await openAddExpense(page)
    await dialog(page).getByRole('textbox', { name: 'Amount' }).fill('48')
    await dialog(page).getByRole('textbox', { name: 'What was it for?' }).fill(name)
    await page.context().setOffline(true)
    await dialog(page).getByRole('button', { name: 'Keep on this phone' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.context().setOffline(false)
  }
}

const focused = (page: Page) => page.evaluate(() => (document.activeElement === document.body ? 'body' : (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').trim().slice(0, 80)))

/** Remove it from the list by keyboard, then take it back with the Undo the keyboard has been put on. */
async function removeAndUndo(page: Page, list: Locator, name: string) {
  await list.getByRole('button', { name: `Remove ${name}` }).press('Enter')
  await expect(list.getByRole('status').filter({ hasText: `Removed “${name}”` })).toBeVisible()
  await expect(list.getByRole('button', { name: 'Undo' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list.getByRole('button', { name: `Remove ${name}` })).toBeFocused()
}

for (const state of ['frozen', 'archived'] as const) {
  test(`one kept expense on a ${state} trip: what it is, no Add, removable with Undo`, async ({ page, mock }) => {
    await keep(page, mock, 'Ramen')
    if (state === 'frozen') trip(mock).settlement_snapshot = { transactions: [] }
    else Object.assign(trip(mock), { archived_at: new Date().toISOString() })
    await page.reload()
    await keptRow(page).click()
    const list = page.getByRole('dialog', { name: 'Not added yet' })
    await expect(list).toContainText('Ramen')
    await expect(list).toContainText('£48.00')
    await expect(list).toContainText('paid by you')
    await expect(list).toContainText(state === 'frozen' ? 'Balances are frozen' : 'This trip is archived')
    await expect(list.getByRole('button', { name: /^Add/ })).toHaveCount(0)
    await removeAndUndo(page, list, 'Ramen')
    await list.getByRole('button', { name: 'Remove Ramen' }).press('Enter')
    await page.keyboard.press('Escape')
    await expect(keptRow(page)).toHaveCount(0)
    await expect.poll(() => focused(page)).not.toBe('body')
    expect(saves(mock)).toHaveLength(0)
  })
}

test('one kept expense on an open trip can be removed from its form, and taken back', async ({ page, mock }) => {
  await keep(page, mock, 'Ramen')
  await keptRow(page).click()
  await dialog(page).getByRole('button', { name: 'Remove from this phone' }).press('Enter')
  const list = page.getByRole('dialog', { name: 'Not added yet' })
  await expect(list.getByRole('button', { name: 'Undo' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(list.getByRole('button', { name: 'Remove Ramen' })).toBeVisible()
  expect(saves(mock)).toHaveLength(0)
})

test('a three-decimal trip: read, and nothing paid, recorded or frozen', async ({ page, mock }) => {
  trip(mock).base_currency = 'KWD'
  mock.db.expenses = mock.db.expenses.filter((e) => e.id === ID.expTaxi)
  Object.assign(mock.db.expenses[0]!, { currency: 'KWD', amount: 25 })
  mock.db.expense_splits = mock.db.expense_splits.filter((s) => s.expense_id === ID.expTaxi)
  for (const who of ['organiser', 'participant'] as const) {
    await signIn(page, mock, who)
    await page.goto(`${T}/money`)
    await expect(page.getByRole('button', { name: 'Record a payment' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Settle up', exact: true }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText("Settling up isn't available for trips in KWD yet.")).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'My statement' })).toBeVisible()
    for (const name of ["I've paid this", 'Freeze balances', 'Record a payment', 'Mark paid']) await expect(sheet.getByRole('button', { name })).toHaveCount(0)
  }
  expect([...mock.writesTo('rpc/record_payment'), ...mock.writesTo('rpc/freeze_settlements')]).toEqual([])
})

/** Every button and badge of what is on top lies inside its card and the screen. */
async function uncut(page: Page) {
  const cut = await page.evaluate(() => {
    const root = [...document.querySelectorAll('[role="dialog"]')].pop() ?? document.querySelector('main')!
    const wide = document.documentElement.clientWidth
    return [...root.querySelectorAll<HTMLElement>('button, [class*="rounded-badge"]')]
      .filter((el) => el.offsetParent !== null && !el.closest('.sr-only,[inert]'))
      .flatMap((el) => {
        const r = el.getBoundingClientRect()
        let right = wide
        let left = 0
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          if (getComputedStyle(p).overflowX === 'visible') continue
          if (/(auto|scroll)/.test(getComputedStyle(p).overflowX) && p.getAttribute('role') !== 'dialog') return []
          const box = p.getBoundingClientRect()
          right = Math.min(right, box.right)
          left = Math.max(left, box.left)
        }
        return r.width > 0 && (r.right > right + 1 || r.left < left - 1) ? [`${el.textContent?.trim().slice(0, 40)} ${Math.round(r.left)}-${Math.round(r.right)} in ${Math.round(left)}-${Math.round(right)}`] : []
      })
  })
  expect(cut).toEqual([])
}

const large = async (page: Page) => {
  await page.addStyleTag({ content: 'html{font-size:200% !important}' })
  await page.waitForTimeout(300)
}

test('320px at twice the text size: payment buttons and the waiting badge are whole', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  await page.setViewportSize({ width: 320, height: 568 })
  mock.db.settlements.push({ ...mock.db.settlements[0]!, id: '00000000-0000-4000-9000-00000000fa01', trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 5, currency: 'GBP', status: 'marked_paid', recorded_adhoc: true, receipt_disputed_at: null })
  for (const who of ['organiser', 'participant'] as const) {
    await signIn(page, mock, who)
    await page.goto(`${T}/money`)
    await expect(page.getByRole('button', { name: 'Settle up', exact: true })).toBeVisible()
    await large(page)
    if (who === 'organiser') await expect(page.getByRole('button', { name: 'Confirm received' })).toBeVisible()
    await uncut(page)
    await page.getByRole('button', { name: 'Settle up', exact: true }).click()
    await expect(dialog(page).getByRole('button', { name: 'My payment details' })).toBeVisible()
    await page.waitForTimeout(400)
    await uncut(page)
  }
})

test('"I\'ve paid this": the question takes the keyboard, and "Yes" leaves it on the figure', async ({ page, mock }) => {
  mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt)
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await dialog(page).getByRole('button', { name: "I've paid this" }).press('Enter')
  const question = page.getByRole('region', { name: 'Did you pay?' })
  await expect(question).toBeFocused()
  await question.getByRole('button', { name: 'Yes, mark as paid' }).press('Enter')
  await expect(question).toHaveCount(0)
  await expect.poll(() => focused(page)).not.toBe('body')
  expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
})

test('after "Freeze balances" the keyboard is on what replaced it; the two ways are one radio group', async ({ page, mock }) => {
  mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt)
  // the two ways give different payments only where a debt goes through a third person: Gina paid for Pat
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  const lift = '00000000-0000-4000-9000-00000000fa11'
  mock.db.expenses.push({ ...taxi, id: lift, paid_by: ID.gina, description: 'Lift passes', amount: 20, base_currency_amount: 20, participant_ids: [ID.pat] })
  mock.db.expense_splits.push({ ...mock.db.expense_splits.find((s) => s.expense_id === ID.expTaxi)!, id: '00000000-0000-4000-9000-00000000fa12', expense_id: lift, user_id: ID.pat, amount: 20, base_currency_amount: 20 })
  mock.override({
    match: (t) => {
      if (t !== 'rpc/freeze_settlements') return false
      trip(mock).settlement_snapshot = { transactions: [] }
      return true
    },
    body: { inserted: 2, deleted_suggested: 0, skipped_duplicates: 0 },
  })
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await dialog(page).getByRole('button', { name: 'Freeze balances' }).press('Enter')
  const step = page.getByRole('dialog', { name: 'Freeze balances?' })
  const radios = step.getByRole('radio')
  await radios.first().focus()
  await page.keyboard.press('ArrowDown')
  await expect(radios.nth(1)).toBeFocused()
  await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true')
  await expect(radios.first()).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('ArrowUp')
  await step.getByRole('button', { name: 'Freeze balances' }).press('Enter')
  await expect(step).toHaveCount(0)
  await expect.poll(() => focused(page)).toContain('Balances are frozen')
})

test('no answer to a save: the keyboard is on "Keep on this phone"', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await page.route('**/rest/v1/rpc/save_expense', (route) => route.abort())
  await openAddExpense(page)
  await dialog(page).getByRole('textbox', { name: 'Amount' }).fill('48')
  await dialog(page).getByRole('textbox', { name: 'What was it for?' }).fill('Ramen')
  await dialog(page).locator('button[type="submit"]').press('Enter')
  await expect(dialog(page).getByRole('button', { name: 'Keep on this phone' })).toBeFocused()
})

test('a debt brought into another trip is not asked for again here', async ({ page, mock }) => {
  mock.db.expenses = mock.db.expenses.filter((e) => e.id !== ID.expReceipt)
  mock.db.settlement_carryovers.push({ id: '00000000-0000-4000-9000-00000000fa02', trip_id: ID.tripDone, source_trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 15, currency: 'GBP', created_by: ID.olive, created_at: new Date().toISOString() })
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await expect(page.getByRole('heading', { name: 'All square' })).toBeVisible()
  await page.getByRole('button', { name: 'How this adds up' }).click()
  await expect(page.getByRole('dialog', { name: 'How this adds up' })).toContainText(/Now on .*you owed Olive/)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^(Settle up|Open Settle up)/ }).first().click()
  await expect(dialog(page).getByText('This is on another trip now. It gets paid there, not here.')).toBeVisible()
  await expect(dialog(page).getByRole('button', { name: "I've paid this" })).toHaveCount(0)
})

test('320px at twice the text size: the money sheets do not scroll sideways', async ({ page, mock, isMobile }) => {
  test.skip(!isMobile, 'phone widths')
  await page.setViewportSize({ width: 320, height: 568 })
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await large(page)
  const sideways = () =>
    page.evaluate(() => {
      const root = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].pop()!
      return [root, ...root.querySelectorAll<HTMLElement>('*')]
        .filter((el) => /(auto|scroll)/.test(getComputedStyle(el).overflowX) || el === root)
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && !['INPUT', 'TEXTAREA', 'TABLE'].includes(el.tagName))
        .map((el) => {
          const edge = el.getBoundingClientRect().left + el.clientWidth
          const out = [...el.querySelectorAll<HTMLElement>('*')].filter((c) => !c.closest('.sr-only') && c.getBoundingClientRect().right > edge + 1)
          return `${el.scrollWidth}>${el.clientWidth} ${out.filter((c) => !out.some((o) => o !== c && c.contains(o))).slice(0, 4).map((c) => `${c.tagName}.${c.className.toString().slice(0, 60)} "${c.textContent?.slice(0, 30)}" @${Math.round(c.getBoundingClientRect().right)}`).join(' ; ')}`
        })
    })
  const check = async (what: string) => {
    await page.waitForTimeout(400)
    expect(await sideways(), what).toEqual([])
  }
  await openAddExpense(page)
  await dialog(page).getByRole('button', { name: /^Split equally/ }).click()
  await check('add expense, split open')
  await page.keyboard.press('Escape')
  await page.goto(`${T}/money`)
  await large(page)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await check('settle up')
  await dialog(page).getByRole('button', { name: 'My statement' }).click()
  await check('statement')
  await page.keyboard.press('Escape')
  await dialog(page).getByRole('button', { name: 'Record a payment' }).first().click()
  await check('record a payment')
  await page.goto(`${T}/money`)
  await large(page)
  await page.getByRole('button', { name: 'How this adds up' }).click()
  await check('how this adds up')
})
