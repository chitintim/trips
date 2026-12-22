/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The money flows, end to end against the mock. The people flows are in people.spec.ts. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, type Problems } from '../support/test'
import { PNG_1PX, parsedReceipt, type MockBackend } from '../support/mock'
import { openAddExpense, openDayGroups } from '../support/app'

const T = `/${ID.tripPlan}`
const editor = (page: Page) => page.getByRole('dialog').last()

async function money(page: Page, mock: MockBackend) {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
}

async function scan(page: Page) {
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
  await page.getByRole('button', { name: /Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
}

/** From the open Add expense form: its receipt row, then a photo. */
async function scanInForm(page: Page) {
  await editor(page).getByRole('button', { name: /Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
}

/** Paid by Pat, and split without Gina. */
async function choosePayerAndPeople(page: Page) {
  await editor(page).getByRole('button', { name: /^Paid by / }).click()
  await editor(page).getByRole('radio', { name: 'Pat Participant' }).click()
  await editor(page).getByRole('button', { name: /^Split (equally|by) / }).click()
  await editor(page).getByRole('button', { name: /Gina Going/ }).click()
}

const saved = async (mock: MockBackend) => {
  await expect.poll(() => mock.writesTo('rpc/save_expense').length).toBe(1)
  return mock.writesTo('rpc/save_expense')[0].body
}

async function expectScanPrefill(page: Page) {
  await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue(/^18\.4/, { timeout: 15_000 })
  await expect(editor(page).getByRole('textbox', { name: 'What was it for?' })).toHaveValue(/Fixture Noodle Bar/)
}

test('"12,50" is saved as 12.50', async ({ page, mock }) => {
  await money(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'Amount' }).fill('12,50')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
  await editor(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.writesTo('rpc/save_expense')[0].body.p_expense.amount).toBe(12.5)
  await openDayGroups(page)
  await expect(page.getByText('£12.50').first()).toBeVisible()
})

test('"12.505" asks which was meant before anything is saved', async ({ page, mock }) => {
  await money(page, mock)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'Amount' }).fill('12.505')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Ambiguous')
  await expect(editor(page).getByRole('button', { name: /12,505/ })).toBeVisible()
  await expect(editor(page).getByRole('button', { name: /12\.51/ })).toBeVisible()
  await editor(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
  await editor(page).getByRole('button', { name: /12\.51/ }).click()
  await editor(page).locator('button[type="submit"]').click()
  await expect.poll(() => mock.writesTo('rpc/save_expense').length).toBe(1)
  expect(mock.writesTo('rpc/save_expense')[0].body.p_expense.amount).toBe(12.51)
})

test.describe('scan a receipt', () => {
  test('the form opens filled in from the scan', async ({ page, mock }) => {
    await money(page, mock)
    await scan(page)
    await expectScanPrefill(page)
    expect(mock.writesTo('functions/parse-receipt')).toHaveLength(1)
  })

  test('...also after the form was opened by hand and closed untouched', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await page.waitForTimeout(600) // long enough for a draft to be written
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await scan(page)
    await expectScanPrefill(page)
  })

  test('...also after a typed draft was discarded', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await page.getByRole('textbox', { name: 'Amount' }).fill('99')
    await page.waitForTimeout(600)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Discard draft' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await scan(page)
    await expectScanPrefill(page)
  })

  test('...also when a typed draft is still stored (page reloaded mid-entry)', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await page.getByRole('textbox', { name: 'Amount' }).fill('99')
    await page.getByRole('textbox', { name: 'What was it for?' }).fill('Half typed')
    await page.waitForTimeout(600)
    page.on('dialog', (d) => void d.accept())
    await page.reload()
    await scan(page)
    await expectScanPrefill(page)
  })

  test('a scan that fails keeps a way to enter it by hand, in plain words', async ({ page, mock }) => {
    await money(page, mock)
    mock.override({ match: (t) => t === 'functions/parse-receipt', status: 500, body: { error: 'TypeError: upstream exploded' } })
    await scan(page)
    await expect(page.getByRole('button', { name: /Enter it yourself instead/ })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(/TypeError|exploded/)
  })

  test('shrinking the photo is allowed by the Content-Security-Policy', async ({ page, mock, problems }: { page: Page; mock: MockBackend; problems: Problems }) => {
    await money(page, mock)
    await scan(page)
    await expectScanPrefill(page)
    expect(problems.csp).toEqual([])
  })
})

test.describe('a scan from the open form keeps what was entered', () => {
  test('payer, people and title stay; the untouched amount is filled', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await choosePayerAndPeople(page)
    await editor(page).getByRole('textbox', { name: 'What was it for?' }).fill('Our ramen night')
    await scanInForm(page)
    await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue(/^18\.4/, { timeout: 15_000 })
    await expect(editor(page).getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Our ramen night')
    await expect(editor(page).getByRole('button', { name: /^Paid by Pat Participant/ })).toBeVisible()
    await editor(page).locator('button[type="submit"]').click()
    const body = await saved(mock)
    expect(body.p_expense).toMatchObject({ paid_by: ID.pat, description: 'Our ramen night', amount: 18.4 })
    const users = body.p_splits.map((s: any) => s.user_id)
    expect(users).toContain(ID.pat)
    expect(users).not.toContain(ID.gina)
    expect(body.p_expense.receipt_url).toBeTruthy()
  })

  test('a custom split and a typed amount stay, and the other amount is offered', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await editor(page).getByRole('textbox', { name: 'Amount' }).fill('20')
    await choosePayerAndPeople(page)
    await editor(page).getByRole('button', { name: 'Custom', exact: true }).click()
    await editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' }).fill('15')
    await scanInForm(page)
    await expect(editor(page).getByText('The receipt says £18.40.')).toBeVisible({ timeout: 15_000 })
    await expect(editor(page).getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('20')
    await expect(editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' })).toHaveValue('15')
    await editor(page).getByRole('button', { name: 'Use that amount' }).click()
    await expect(editor(page).getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('18.4')
    await expect(editor(page).getByText('The receipt says')).toHaveCount(0)
    await expect(editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' })).toHaveValue('15')
  })

  test('a second scan follows the same rules', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await choosePayerAndPeople(page)
    await scanInForm(page)
    await expectScanPrefill(page)
    mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: parsedReceipt({ vendor_name: 'Second Shop', total: 7, subtotal: 7, line_items: [] }) } })
    await editor(page).getByRole('button', { name: 'Remove receipt' }).click()
    await scanInForm(page)
    await expect(editor(page).getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Second Shop', { timeout: 15_000 })
    await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue('7')
    await expect(editor(page).getByRole('button', { name: /^Paid by Pat Participant/ })).toBeVisible()
    await expect(editor(page).getByRole('button', { name: /^Itemise ·/ })).toHaveCount(0)
  })
})

test('record a payment: it waits for the receiver to confirm', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: /Record a payment/ }).click()
  await editor(page).getByRole('combobox', { name: 'Who did you pay?' }).selectOption(ID.olive)
  await editor(page).getByLabel(/^Amount/).fill('5')
  await editor(page).locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(mock.writesTo('rpc/record_payment')).toHaveLength(1)
  expect(mock.writesTo('rpc/record_payment')[0].body).toMatchObject({ p_amount: 5, p_to_user: ID.olive })
  // The receiver is emailed once.
  await expect.poll(() => mock.writesTo('functions/payment-notice').length).toBe(1)
})

test('a deleted expense can be put back with Undo', async ({ page, mock }) => {
  await money(page, mock)
  await openDayGroups(page)
  mock.rememberForUndo(ID.expDinner)
  await page.getByRole('button', { name: /Welcome dinner/ }).click()
  await editor(page).getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Delete expense' }).click()
  await expect(page.getByText('Welcome dinner')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => mock.writesTo('rpc/restore_expense').length).toBe(1)
  await openDayGroups(page)
  await expect(page.getByText('Welcome dinner')).toBeVisible()
})

for (const who of ['organiser', 'participant'] as const) {
  test(`My statement adds up to the balance shown (${who})`, async ({ page, mock }) => {
    await signIn(page, mock, who)
    await page.goto(`${T}/money`)
    const position = page.getByText(/^(You're owed|You owe) £[\d.,]+$|^All square$/).first()
    await expect(position).toBeVisible()
    const shown = (await position.textContent())!
    await page.getByRole('button', { name: 'Settle up', exact: true }).click()
    await page.getByRole('button', { name: 'My statement' }).click()
    const sheet = page.getByRole('dialog', { name: /Statement for/ })
    const headline = (await sheet.locator('p').filter({ hasText: /^(You are owed|You're owed|You owe|All square)/ }).first().textContent())!
    const net = (await sheet.locator('dt:text-is("Net") + dd').textContent())!
    expect(net).toBe(headline)
    expect(headline.replace(/^You are owed/, "You're owed")).toContain(shown)
    // The four lines really add up to the net.
    const amount = async (label: string) => Math.round(Number((await sheet.locator(`dt:text-is("${label}") + dd`).textContent())!.replace(/[^\d.-]/g, '')) * 100)
    const total = (await amount('Paid for the group')) - (await amount('Your share of expenses')) + (await amount('Payments made')) - (await amount('Payments received'))
    expect(Math.abs(total)).toBe(Math.round(Number(net.replace(/[^\d.]/g, '')) * 100))
  })
}

test('one tap from Money to the amount, with the cursor in it', async ({ page, mock }) => {
  await money(page, mock)
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
  await expect(page.getByRole('textbox', { name: 'Amount' })).toBeFocused()
  await expect(editor(page).locator('button[type="submit"]')).toHaveText('Add expense')
  await page.getByRole('textbox', { name: 'Amount' }).fill('60')
  await expect(editor(page).locator('button[type="submit"]')).toHaveText('Add £60')
})

test('a scan that fails keeps what was already typed, with the photo attached', async ({ page, mock }) => {
  await money(page, mock)
  mock.override({ match: (t) => t === 'functions/parse-receipt', status: 500, body: { error: 'x' } })
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Half typed')
  await page.getByRole('button', { name: /Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
  await page.getByRole('button', { name: /Enter it yourself instead/ }).click()
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Half typed')
  await expect(editor(page).getByText('Receipt attached')).toBeVisible()
})

test('the first expense is on the first screen, and no amount is red for being owed', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  const row = page.getByRole('button', { name: /Welcome dinner/ })
  await expect(row).toBeVisible()
  const box = (await row.boundingBox())!
  expect(box.y + box.height).toBeLessThan(844 - 64)
  const red = await page.evaluate(() => {
    const danger = document.createElement('i')
    danger.style.color = 'var(--text-danger)'
    document.body.append(danger)
    const colour = getComputedStyle(danger).color
    danger.remove()
    return [...document.querySelectorAll('main *')].filter((e) => /[£¥€]\d/.test(e.textContent ?? '') && !e.children.length && getComputedStyle(e).color === colour).length
  })
  expect(red).toBe(0)
})
