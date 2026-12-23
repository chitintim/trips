/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The money flows, end to end against the mock. The people flows are in people.spec.ts. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, type Problems } from '../support/test'
import { PNG_1PX, PDF_BYTES, parsedReceipt, type MockBackend } from '../support/mock'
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

async function chooseEuro(page: Page) {
  await editor(page).getByRole('button', { name: /^Currency: / }).click()
  await editor(page).getByRole('textbox', { name: 'Search currency' }).fill('EUR')
  await editor(page).getByRole('button', { name: /EUR/ }).last().click()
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
    await editor(page).getByRole('button', { name: 'Use receipt values' }).click()
    await expect(editor(page).getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('18.4')
    await expect(editor(page).getByText('The receipt says')).toHaveCount(0)
    await expect(editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' })).toHaveValue('15')
  })

  test('an emptied title and a chosen currency stay through a scan', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    const title = editor(page).getByRole('textbox', { name: 'What was it for?' })
    await title.fill('x')
    await title.fill('')
    await chooseEuro(page)
    await scanInForm(page)
    await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue(/^18\.4/, { timeout: 15_000 })
    await expect(title).toHaveValue('')
    await expect(editor(page).getByRole('button', { name: 'Currency: EUR' })).toBeVisible()
    await editor(page).getByRole('button', { name: 'Use receipt values' }).click()
    await expect(title).toHaveValue(/Fixture Noodle Bar/)
    await expect(editor(page).getByRole('button', { name: 'Currency: GBP' })).toBeVisible()
  })

  test('Itemise takes the receipt currency, says so, and Undo puts the form back', async ({ page, mock }) => {
    // The amount was typed in the currency the form opened with; nobody chose it. (A chosen one is asked about: see below.)
    readsYen(mock)
    await money(page, mock)
    await openAddExpense(page)
    await editor(page).getByRole('textbox', { name: 'Amount' }).fill('20')
    await scanInForm(page)
    await editor(page).getByRole('button', { name: /^Itemise ·/ }).click({ timeout: 15_000 })
    const sheet = page.getByRole('dialog', { name: 'Itemise receipt' })
    await expect(sheet.getByText('The amount and currency now come from the receipt.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Undo' }).click()
    await expect(editor(page).getByRole('textbox', { name: 'Amount', exact: true })).toHaveValue('20')
    await expect(editor(page).getByRole('button', { name: 'Currency: GBP' })).toBeVisible()
  })

  test('a second photo that is not read says the first one\'s items are gone', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await scanInForm(page)
    await expectScanPrefill(page)
    await editor(page).getByRole('button', { name: 'Remove receipt' }).click()
    await editor(page).getByRole('button', { name: /Scan or attach a receipt/ }).click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Just attach it' }).click()
    await (await chooser).setFiles({ name: 'other.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
    await expect(editor(page).getByText("This photo wasn't read, so the first receipt's items and notes were cleared.")).toBeVisible()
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
  await editor(page).getByRole('button', { name: 'Edit', exact: true }).click()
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
  // With something still missing the button names no amount.
  await expect(editor(page).locator('button[type="submit"]')).toHaveText('Add expense')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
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

test.describe('receipts, settling up and the list', () => {
  const amount = (page: Page) => editor(page).getByRole('textbox', { name: 'Amount', exact: true })
  const submit = (page: Page) => editor(page).locator('button[type="submit"]')

  test('"Just attach it" attaches the photo, reads nothing and changes nothing', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await amount(page).fill('12')
    await editor(page).getByRole('textbox', { name: 'What was it for?' }).fill('Kept as typed')
    await editor(page).getByRole('button', { name: /Scan or attach a receipt/ }).click()
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: 'Just attach it' }).click()
    await (await chooser).setFiles({ name: 'receipt.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })
    // A PDF has no picture: the row says what it is.
    await expect(editor(page).getByRole('button', { name: /^View receipt PDF/ })).toBeVisible()
    await expect(amount(page)).toHaveValue('12')
    await submit(page).click()
    const body = await saved(mock)
    expect(body.p_expense).toMatchObject({ amount: 12, description: 'Kept as typed' })
    expect(body.p_expense.receipt_url).toBeTruthy()
    expect(mock.writesTo('functions/parse-receipt')).toHaveLength(0)
  })

  test('after a scan the itemise choice has the filled button', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await scanInForm(page)
    await expectScanPrefill(page)
    const filled = () => editor(page).evaluate((d) => {
      const probe = document.createElement('i')
      probe.style.background = 'var(--action)'
      d.append(probe)
      const action = getComputedStyle(probe).backgroundColor
      probe.remove()
      return [...d.querySelectorAll('button')].filter((b) => getComputedStyle(b).backgroundColor === action && !b.hasAttribute('aria-pressed')).map((b) => b.textContent)
    })
    await expect.poll(filled).toEqual(['Itemise · 1 item read'])
    await editor(page).getByRole('button', { name: 'Split the total equally' }).click()
    await page.mouse.move(0, 0) // "Add" comes up under the pointer, and a button under it is drawn pressed
    await expect.poll(filled).toEqual([await submit(page).textContent()])
  })

  test('a custom split that does not add up says by how much, and the button names no amount', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await amount(page).fill('18400')
    await editor(page).getByRole('textbox', { name: 'What was it for?' }).fill('Dinner')
    await expect(amount(page)).toHaveValue('18,400')
    await expect(editor(page).getByText(/^= /)).toHaveCount(0)
    await editor(page).getByRole('button', { name: /^Split equally / }).click()
    await editor(page).getByRole('button', { name: 'Custom', exact: true }).click()
    await editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' }).fill('100')
    await expect(submit(page)).toHaveText('Add expense')
    await expect(editor(page).getByText('£18,300.00 still to share out').first()).toBeVisible()
    await editor(page).getByRole('textbox', { name: 'Amount for Pat Participant' }).fill('19000')
    await expect(editor(page).getByText('£600.00 too much').first()).toBeVisible()
    await submit(page).click()
    expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
  })

  test('frozen while Add expense is open: the sheet stays and says why', async ({ page, mock }) => {
    await page.clock.install()
    await money(page, mock)
    await openAddExpense(page)
    await amount(page).fill('5')
    mock.db.trips.find((t) => t.id === ID.tripPlan)!.settlement_snapshot = { transactions: [], balances: [], created_at: new Date().toISOString() }
    // The trip is read again when the window gets the focus back and what was read is no longer fresh.
    await page.clock.fastForward('01:00')
    await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    await expect(page.getByRole('dialog', { name: 'Add expense' })).toContainText('Balances are frozen')
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Balances are frozen.', { exact: true })).toBeVisible()
    // Not square and nothing can be recorded: the one button is all there is.
    await expect(page.getByRole('button', { name: 'Settle up', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Open Settle up/ })).toHaveCount(0)
  })

  test('square on a finished trip that is not frozen: Settle up is one tap away', async ({ page, mock }) => {
    const trip = mock.db.trips.find((t) => t.id === ID.tripDone)!
    Object.assign(trip, { settlement_snapshot: null, settlement_snapshot_at: null, settlement_snapshot_by: null })
    await signIn(page, mock)
    await page.goto(`/${ID.tripDone}/money`)
    await expect(page.getByRole('heading', { name: 'All square' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Record a payment/ })).toBeVisible()
    await page.getByRole('button', { name: /Open Settle up/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Settle up' })
    await expect(sheet.getByRole('button', { name: 'My statement' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: /CSV|Export/i }).first()).toBeVisible()
  })

  test('a payment to confirm shows the note and what would be asked for without it', async ({ page, mock }) => {
    mock.db.settlements.push({ ...mock.db.settlements[0], id: '00000000-0000-4000-9000-000000000001', trip_id: ID.tripPlan, from_user_id: ID.pat, to_user_id: ID.olive, amount: 400, status: 'marked_paid', notes: 'Sent from the airport' })
    await money(page, mock)
    await expect(page.getByText('Note from Pat Participant: "Sent from the airport"')).toBeVisible()
    await expect(page.getByText(/Without this payment, .+ £[\d.,]+.*(to settle up|anything)/)).toBeVisible()
    await expect(page.getByText('Waiting for you to confirm', { exact: true })).toBeVisible()
  })

  test('twenty expenses and an older payment: "Show earlier" reaches it', async ({ page, mock }) => {
    const [first] = mock.db.expenses
    const split = mock.db.expense_splits.find((s) => s.expense_id === first.id)!
    mock.db.expenses = mock.db.expenses.filter((e) => e.trip_id !== ID.tripPlan)
    for (let i = 0; i < 20; i++) {
      const id = `00000000-0000-4000-9000-0000000001${String(i).padStart(2, '0')}`
      mock.db.expenses.push({ ...first, id, description: `Round ${i + 1}`, payment_date: '2026-05-02' })
      mock.db.expense_splits.push({ ...split, id: `${id.slice(0, -4)}02${id.slice(-2)}`, expense_id: id })
    }
    mock.db.settlements.push({ ...mock.db.settlements[0], id: '00000000-0000-4000-9000-000000000002', trip_id: ID.tripPlan, amount: 3, settled_at: '2026-04-01T10:00:00.000Z' })
    await money(page, mock)
    await expect(page.getByText('Pat Participant paid you')).toHaveCount(0)
    await page.getByRole('button', { name: 'Show earlier' }).click()
    await expect(page.getByText('Pat Participant paid you')).toBeVisible()
  })

  test('the itemised editor: its panel belongs to its tab, and printed prices say so', async ({ page, mock }) => {
    await money(page, mock)
    await openAddExpense(page)
    await scanInForm(page)
    await editor(page).getByRole('button', { name: /^Itemise ·/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Itemise receipt' })
    const tab = sheet.getByRole('tab', { name: 'Line items' })
    const panel = sheet.getByRole('tabpanel', { name: 'Line items' })
    expect(await tab.getAttribute('aria-controls')).toBe(await panel.getAttribute('id'))
    await expect(sheet.locator('[data-sheet-footer]').getByRole('button', { name: 'Save, then who had what' })).toBeVisible()
  })

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 320]) {
      test(`Add expense with a long name at ${width}px, ${scheme}: nothing broken, small or sideways`, async ({ page, mock }) => {
        await page.emulateMedia({ colorScheme: scheme })
        await page.setViewportSize({ width, height: 780 })
        mock.db.users.find((u) => u.id === ID.gina)!.full_name = 'Alexander Featherstonehaugh-Cholmondeley'
        await money(page, mock)
        await openAddExpense(page)
        await amount(page).fill('60')
        await editor(page).getByRole('button', { name: /^Split equally / }).click()
        for (const mode of ['Custom', '%', 'Shares']) {
          await editor(page).getByRole('button', { name: mode, exact: true }).click()
          const found = await editor(page).evaluate((dialog) => {
            const broken: string[] = []
            for (const name of dialog.querySelectorAll('.wrap-names')) {
              const node = name.firstChild!
              const text = node.textContent!
              const range = document.createRange()
              for (const m of text.matchAll(/[^\s-]+/g)) {
                range.setStart(node, m.index)
                range.setEnd(node, m.index + m[0].length)
                if (range.getClientRects().length > 1) broken.push(m[0])
              }
            }
            const fields = [...dialog.querySelectorAll<HTMLInputElement>('input[aria-label^="Amount for"], input[aria-label^="Percentage for"]')].map((i) => {
              const row = i.closest('.flex-wrap')!
              const name = row.querySelector('.wrap-names')!.getBoundingClientRect()
              const box = i.getBoundingClientRect()
              return { width: box.width, beside: box.top < name.bottom }
            })
            const scroller = [...dialog.querySelectorAll<HTMLElement>('*')].filter((e) => getComputedStyle(e).overflowY === 'auto')
            const small = [...dialog.querySelectorAll<HTMLElement>('button, input:not([type="file"])')].filter((e) => e.offsetParent && (e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)).map((e) => e.outerHTML.slice(0, 80))
            const footer = dialog.querySelector<HTMLElement>('[data-sheet-footer]')!
            return {
              broken,
              fields,
              sideways: scroller.some((e) => e.scrollWidth > e.clientWidth),
              small,
              // Under the pinned bar there is only the sheet: the body ends where the bar starts.
              overlap: footer.getBoundingClientRect().top < footer.previousElementSibling!.getBoundingClientRect().bottom - 0.5,
              footerBackground: getComputedStyle(footer).backgroundColor,
            }
          })
          expect(found.broken, mode).toEqual([])
          expect(found.sideways, mode).toBe(false)
          expect(found.small, mode).toEqual([])
          expect(found.overlap, mode).toBe(false)
          expect(found.footerBackground).toBe('rgba(0, 0, 0, 0)')
          for (const f of found.fields) {
            expect(f.width, mode).toBeGreaterThanOrEqual(mode === 'Custom' ? 112 : 96)
            if (width === 390) expect(f.beside, mode).toBe(true)
          }
        }
      })
    }
  }
})

// ---------------------------------------------------------------------------
// What a scan brought goes with its receipt, and the items' currency is what is saved
// ---------------------------------------------------------------------------

const yen = () =>
  parsedReceipt({
    currency: 'JPY', total: 2000, subtotal: 2000, line_items: [],
    v2: {
      receipt: {
        vendor_name: 'Fixture Noodle Bar', receipt_date: null, currency: 'JPY', total: 2000, subtotal: 2000, tip: null, rounding_adjustment: null, tax: [], discounts: [], service_charge: null,
        line_items: [{ name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 2000, line_total: 2000, discounts: [], printed_field: 'both' }],
      },
      reconciliation: { reconciled: true },
    },
  })
const readsYen = (mock: MockBackend) => mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: yen() }, times: 1 })
const itemise = (page: Page) => editor(page).getByRole('button', { name: /^Itemise ·/ })

/** The buttons in the open sheet that stand out: filled, or tonal. */
const mainButtons = (page: Page) =>
  editor(page).evaluate((d) => {
    const probe = document.createElement('i')
    probe.style.background = 'var(--action)'
    d.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...d.querySelectorAll('button')]
      .filter((b) => !b.hasAttribute('aria-pressed') && (getComputedStyle(b).backgroundColor === action || b.hasAttribute('data-tonal')))
      .map((b) => (b.textContent ?? '').trim())
  })

async function typedThenScannedYen(page: Page, mock: MockBackend) {
  readsYen(mock)
  await money(page, mock)
  await openAddExpense(page)
  await editor(page).getByRole('textbox', { name: 'Amount' }).fill('20')
  await scanInForm(page)
  await expect(itemise(page)).toBeVisible({ timeout: 15_000 })
}

for (const [how, replace] of [
  ['removed', async (page: Page) => editor(page).getByRole('button', { name: 'Remove receipt' }).click()],
  ['replaced by a picked file', async (page: Page) => editor(page).locator('input[aria-label="Receipt"]').setInputFiles({ name: 'other.pdf', mimeType: 'application/pdf', buffer: PDF_BYTES })],
  [
    'removed, and the next scan fails',
    async (page: Page, mock: MockBackend) => {
      await editor(page).getByRole('button', { name: 'Remove receipt' }).click()
      mock.override({ match: (t) => t === 'functions/parse-receipt', status: 500, body: { error: 'x' } })
      await scanInForm(page)
      await page.getByRole('button', { name: 'Enter it yourself instead' }).click()
    },
  ],
] as const) {
  test(`a scanned receipt that is ${how} takes its items with it`, async ({ page, mock }) => {
    await typedThenScannedYen(page, mock)
    await replace(page, mock)
    await expect(itemise(page)).toHaveCount(0)
    await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue('20')
    await editor(page).getByRole('button', { name: /^Split equally/ }).click()
    await editor(page).getByRole('button', { name: /^Itemised/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Itemise receipt' })
    await expect(sheet.getByRole('textbox', { name: 'Item name' })).toHaveValue('')
    await expect(sheet).not.toContainText('¥')
  })
}

for (const [choice, currency, shown] of [
  [/^Use ¥2,000 /, 'JPY', '¥2,000'],
  [/^Use £2,000\.00 /, 'GBP', '£2,000.00'],
] as const) {
  test(`a currency changed after the scan is asked about, and "${choice}" saves what the screen shows`, async ({ page, mock }) => {
    readsYen(mock)
    mock.override({ match: (t) => t === 'rpc/create_itemised_expense', body: { id: ID.expReceipt, code: 'CLAIMABC', description: 'x', replayed: false } })
    await money(page, mock)
    await openAddExpense(page)
    await scanInForm(page)
    await expect(itemise(page)).toBeVisible({ timeout: 15_000 })
    await editor(page).getByRole('button', { name: /^Currency: / }).click()
    await editor(page).getByRole('textbox', { name: 'Search currency' }).fill('GBP')
    await editor(page).getByRole('button', { name: /^GBP/ }).last().click()
    const question = editor(page).getByText('The receipt was read as ¥2,000. You chose pounds.')
    await expect(question).toBeVisible()
    // While it stands the main action is tonal, says why, and goes to the question instead of opening or saving anything.
    await expect(itemise(page)).toHaveAttribute('data-tonal', '')
    await expect.poll(() => mainButtons(page)).toEqual([expect.stringMatching(/Itemise/)])
    await itemise(page).click()
    await expect(editor(page).getByRole('alert').filter({ hasText: 'Answer the question above first.' })).toBeVisible()
    await expect(editor(page).getByRole('button', { name: /^Use £2,000\.00 / })).toBeFocused()
    expect(mock.writesTo('rpc/create_itemised_expense')).toHaveLength(0)

    await editor(page).getByRole('button', { name: choice }).click()
    await expect(question).toHaveCount(0)
    await itemise(page).click()
    const sheet = page.getByRole('dialog', { name: 'Itemise receipt' })
    await expect(sheet).toContainText(shown)
    await sheet.getByRole('button', { name: 'Save, then who had what' }).click()
    await expect.poll(() => mock.writesTo('rpc/create_itemised_expense').length).toBe(1)
    const body = JSON.stringify(mock.writesTo('rpc/create_itemised_expense')[0].body)
    expect(body).toContain('"amount":2000')
    expect(body).toContain(`"currency":"${currency}"`)
  })
}

test('a scan with no total and no shop leaves a restored amount and title', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'functions/parse-receipt', body: { success: true, data: parsedReceipt({ vendor_name: '', total: 0, subtotal: 0, receipt_date: '', line_items: [] }) } })
  await money(page, mock)
  await openAddExpense(page)
  await editor(page).getByRole('textbox', { name: 'Amount' }).fill('55.20')
  await editor(page).getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
  await page.waitForTimeout(600)
  page.on('dialog', (d) => void d.accept())
  await page.reload()
  await openAddExpense(page)
  await scanInForm(page)
  await expect(editor(page).getByText('Receipt attached')).toBeVisible({ timeout: 15_000 })
  await expect(editor(page).getByRole('textbox', { name: 'Amount' })).toHaveValue('55.20')
  await expect(editor(page).getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Lift passes')
  await expect(editor(page).getByText('Restored your unsaved expense')).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`after a scan one button stands out in each state, at ${width}px, ${scheme}`, async ({ page, mock }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 700 })
      readsYen(mock)
      await money(page, mock)
      await openAddExpense(page)
      await scanInForm(page)
      await expect(itemise(page)).toBeVisible({ timeout: 15_000 })
      const toEnd = () => editor(page).getByText('Scan or attach a receipt').or(editor(page).getByText('Receipt attached')).scrollIntoViewIfNeeded()
      const check = async (expected: RegExp) => {
        for (const scroll of [async () => {}, toEnd]) {
          await scroll()
          await page.mouse.move(0, 0) // a filled button under the pointer is drawn pressed
          await expect.poll(async () => (await mainButtons(page)).join(' | ')).toMatch(expected)
          await expect(editor(page).locator('[data-sheet-footer] button').first()).toBeInViewport()
        }
      }
      await check(/^Itemise · 1 item read$/)
      await expect(editor(page).locator('button[type="submit"]')).toHaveCount(0)
      // A double tap answers the question and does not go on to save.
      await editor(page).getByRole('button', { name: 'Split the total equally' }).dblclick()
      await page.waitForTimeout(300)
      expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
      await check(/^Add ¥2,000/)
      await expect(itemise(page)).toBeVisible()
      await editor(page).getByRole('button', { name: /^Split equally/ }).click()
      // Four ways on one line, and itemising as a row under them.
      const tops = await Promise.all(['Equal', 'Custom', '%', 'Shares'].map(async (name) => (await editor(page).getByRole('button', { name, exact: true }).boundingBox())!.y))
      expect(new Set(tops.map(Math.round)).size).toBe(1)
      await expect(editor(page).getByRole('button', { name: /^Itemised / })).toBeVisible()
      await itemise(page).click()
      await expect.poll(() => mainButtons(page)).toEqual(['Save, then who had what'])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }
}

test('spend per day skips the days with nothing and says how many there were', async ({ page, mock }) => {
  await money(page, mock)
  await page.getByRole('button', { name: 'How this adds up' }).click()
  await page.getByRole('button', { name: 'By category and day' }).click()
  const list = page.getByRole('list', { name: 'Spending per day' })
  await expect(list).toBeVisible()
  await expect(list).not.toContainText('£0.00')
  await expect(page.getByText(/^No spending on \d+ days?$/)).toBeVisible()
})

test('receipts: a PDF is a named tile, not a broken picture, and a file that cannot be fetched says so', async ({ page, mock }) => {
  const [first, second] = mock.db.expenses.filter((e) => e.trip_id === ID.tripPlan)
  Object.assign(first, { receipt_url: 'x/one.pdf', description: 'A PDF receipt' })
  Object.assign(second, { receipt_url: 'x/gone.png', description: 'A lost receipt' })
  mock.override({ match: (t) => t.includes('sign') && t.includes('gone'), status: 404, body: { message: 'not found' } })
  await money(page, mock)
  await page.getByRole('button', { name: 'How this adds up' }).click()
  await page.getByRole('button', { name: 'By category and day' }).click()
  const pdf = page.getByRole('button', { name: 'A PDF receipt', exact: true })
  await expect(pdf).toBeVisible()
  await expect(pdf.locator('img')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Couldn't load\. Tap to try again.*A lost receipt/ })).toBeVisible()
})

/**
 * The picture of a receipt on the row that opens it, inside an expense that is there to read (an archived trip's). None in the list.
 * The expense is the fixtures' "Welcome dinner" (not itemised), given each kind of file in turn.
 */
test.describe('the receipt row inside an expense', () => {
  const signs = (mock: MockBackend) => mock.log.filter((l) => l.includes('storage/v1/object/sign/receipts'))

  async function archived(page: Page, mock: MockBackend, file: string) {
    mock.db.trips.find((t) => t.id === ID.tripPlan)!.archived_at = new Date().toISOString()
    mock.db.expenses.find((e) => e.id === ID.expDinner)!.receipt_url = file
    await money(page, mock)
    await openDayGroups(page)
  }
  const open = async (page: Page) => {
    await page.getByRole('button', { name: /Welcome dinner/ }).first().click()
    const sheet = page.getByRole('dialog', { name: 'Expense', exact: true })
    await expect(sheet).toBeVisible()
    return sheet
  }
  const viewRow = (page: Page) => page.getByRole('dialog', { name: 'Expense', exact: true }).getByRole('button', { name: /^View receipt/ })
  const square = (page: Page) => page.locator('[data-receipt-preview]')

  async function expectSquare(page: Page, state: 'picture' | 'pdf' | 'failed' | 'loading') {
    await expect(square(page)).toHaveAttribute('data-receipt-preview', state)
    const seen = await square(page).evaluate((el) => {
      const s = getComputedStyle(el)
      const box = el as HTMLElement
      const img = el.querySelector('img')
      // Layout sizes: the sheet may still be growing into place.
      return { w: box.offsetWidth, h: box.offsetHeight, radius: s.borderRadius, border: s.borderTopWidth, animation: s.animationName, drawn: !!img && img.naturalWidth > 0, icon: !!el.querySelector('svg'), alt: img?.getAttribute('alt') ?? null }
    })
    expect(seen).toMatchObject({ w: 48, h: 48, radius: '10px', border: '1px', animation: 'none' })
    expect(seen.drawn).toBe(state === 'picture')
    expect(seen.icon).toBe(state === 'pdf' || state === 'failed')
    if (state === 'picture') expect(seen.alt).toBe('')
  }

  const cases = [
    ['a photo', 'u/photo.png', 'picture', 'View receipt'],
    ['a PDF', 'u/bill.pdf', 'pdf', 'View receipt PDF'],
    ['a link that fails', 'u/gone.png', 'failed', 'View receipt Couldn’t load the picture'],
    ['a picture that cannot be drawn', 'u/broken.png', 'failed', 'View receipt Couldn’t load the picture'],
  ] as const

  for (const [what, file, state, name] of cases) {
    test(`${what}: a 48px square in both themes at 390 and 320, and the row opens the viewer`, async ({ page, mock }) => {
      if (file === 'u/gone.png') mock.override({ match: (t) => t.includes('object/sign') && t.includes('gone'), status: 404, body: { message: 'not found' } })
      await page.route(/object\/sign\/receipts\/u\/broken\.png\?/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: 'not a picture', headers: { 'access-control-allow-origin': '*' } }))
      await archived(page, mock, file)
      // Opening Money asks for no receipt.
      await page.waitForLoadState('networkidle')
      expect(signs(mock)).toEqual([])
      await open(page)
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 800 })
          await expectSquare(page, state)
          await expect(viewRow(page)).toHaveAccessibleName(name)
          expect((await viewRow(page).boundingBox())!.height).toBeGreaterThanOrEqual(56)
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        }
      }
      // From the keyboard.
      await viewRow(page).focus()
      await page.keyboard.press('Enter')
      const viewer = page.getByRole('dialog', { name: 'Welcome dinner' })
      await expect(viewer).toBeVisible()
      if (state === 'failed') {
        await expect(viewer.getByRole('alert')).toHaveText("Couldn't load the receipt.")
        await expect(viewer.getByRole('button', { name: 'Try again' })).toBeVisible()
      } else if (state === 'pdf') await expect(viewer.locator('iframe')).toBeAttached()
      else await expect(viewer.getByRole('img', { name: 'Welcome dinner' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(viewer).toHaveCount(0)
      await viewRow(page).click()
      await expect(viewer).toBeVisible()
    })
  }

  for (const [what, file, state, name] of cases) {
    test(`${what}, in the editor: the same square, and Replace and Remove beside the row`, async ({ page, mock }) => {
      if (file === 'u/gone.png') mock.override({ match: (t) => t.includes('object/sign') && t.includes('gone'), status: 404, body: { message: 'not found' } })
      await page.route(/object\/sign\/receipts\/u\/broken\.png\?/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: 'not a picture', headers: { 'access-control-allow-origin': '*' } }))
      mock.db.expenses.find((e) => e.id === ID.expDinner)!.receipt_url = file
      await money(page, mock)
      await openDayGroups(page)
      await page.getByRole('button', { name: /Welcome dinner/ }).first().click()
      await editor(page).getByRole('button', { name: 'Edit', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Edit expense' })).toBeVisible()
      // With the picture's icon buttons beside it, the row is the first button of that name.
      const row = editor(page).getByRole('button', { name: /^View receipt/ })
      await row.scrollIntoViewIfNeeded()
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 800 })
          await expectSquare(page, state)
          await expect(row).toHaveAccessibleName(name === 'View receipt' ? 'View receipt Receipt attached' : name)
          await expect(editor(page).getByRole('button', { name: 'Replace receipt' })).toBeVisible()
          await expect(editor(page).getByRole('button', { name: 'Remove receipt' })).toBeVisible()
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        }
      }
      await row.click()
      await expect(page.getByRole('dialog', { name: 'Welcome dinner' })).toBeVisible()
    })
  }

  test('"Try again" in the viewer works', async ({ page, mock }) => {
    mock.override({ match: (t) => t.includes('object/sign'), status: 404, body: { message: 'not found' } })
    await archived(page, mock, 'u/later.png')
    await open(page)
    await expectSquare(page, 'failed')
    await viewRow(page).click()
    const viewer = page.getByRole('dialog', { name: 'Welcome dinner' })
    await expect(viewer.getByRole('alert')).toBeVisible()
    await expect(viewer.getByRole('button', { name: 'Download' })).toBeDisabled()
    mock.overrides.length = 0
    await viewer.getByRole('button', { name: 'Try again' }).click()
    await expect(viewer.getByRole('img', { name: 'Welcome dinner' })).toBeVisible()
    await expect(viewer.getByRole('button', { name: 'Download' })).toBeEnabled()
  })

  test('slow: an empty still square of the same size, then the picture, and nothing moves', async ({ page, mock }) => {
    mock.override({ match: (t, method) => method === 'POST' && t.includes('object/sign'), delay: 2500, times: 1 })
    await archived(page, mock, 'u/slow.png')
    await open(page)
    await expectSquare(page, 'loading')
    // Its size, and its place in the sheet, as laid out (the sheet itself may still be moving into place).
    const place = () =>
      viewRow(page).evaluate((el) => {
        const row = el as HTMLElement
        return [row.offsetWidth, row.offsetHeight, row.offsetTop]
      })
    const before = await place()
    await expectSquare(page, 'picture')
    expect(await place()).toEqual(before)
  })

  test('offline: the row says the picture did not load and still opens; back online it loads by itself', async ({ page, mock, context }) => {
    await archived(page, mock, 'u/offline.png')
    await page.waitForLoadState('networkidle')
    await page.route(/storage\/v1\/object/, (route) => route.abort('internetdisconnected'))
    await context.setOffline(true)
    await open(page)
    await expectSquare(page, 'failed')
    await viewRow(page).click()
    const viewer = page.getByRole('dialog', { name: 'Welcome dinner' })
    await expect(viewer.getByRole('button', { name: 'Try again' })).toBeVisible()
    await page.unroute(/storage\/v1\/object/)
    await context.setOffline(false)
    await expect(viewer.getByRole('img', { name: 'Welcome dinner' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expectSquare(page, 'picture')
  })
})
