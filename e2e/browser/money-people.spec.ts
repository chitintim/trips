/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed test data */
/** The money and people flows, end to end against the mock. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, type Problems } from '../support/test'
import { PNG_1PX, type MockBackend } from '../support/mock'
import { openAddExpense, openDayGroups } from '../support/app'

const T = `/${ID.tripPlan}`
const editor = (page: Page) => page.getByRole('dialog').last()

async function money(page: Page, mock: MockBackend) {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
}

async function scan(page: Page) {
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
  await page.getByRole('button', { name: /Scan a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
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
  await expect(editor(page).locator('button[type="submit"]')).toBeDisabled()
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
    // DEFECT (low): browser-image-compression starts a blob: worker, which `worker-src 'self'` refuses; the photo is shrunk on the main thread instead.
    test.fail()
    await money(page, mock)
    await scan(page)
    await expectScanPrefill(page)
    expect(problems.csp.filter((v) => v.blocked !== 'eval')).toEqual([])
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
  await page.getByRole('button', { name: 'Edit' }).first().click()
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
    const position = page.getByText(/^(You're owed|You owe) £[\d.,]+$|^You're square/).first()
    await expect(position).toBeVisible()
    const shown = (await position.textContent())!
    await page.getByRole('button', { name: 'Settle', exact: true }).click()
    await page.getByRole('button', { name: 'My statement' }).click()
    const sheet = page.getByRole('dialog', { name: /Statement for/ })
    const headline = (await sheet.locator('p.text-lg').textContent())!
    const net = (await sheet.locator('dt:text-is("Net") + dd').textContent())!
    expect(net).toBe(headline)
    expect(headline.replace(/^You are owed/, "You're owed")).toContain(shown.replace(/^You're square.*/, 'All square'))
    // The four lines really add up to the net.
    const amount = async (label: string) => Math.round(Number((await sheet.locator(`dt:text-is("${label}") + dd`).textContent())!.replace(/[^\d.-]/g, '')) * 100)
    const total = (await amount('Paid for the group')) - (await amount('Your share of expenses')) + (await amount('Payments made')) - (await amount('Payments received'))
    expect(Math.abs(total)).toBe(Math.round(Number(net.replace(/[^\d.]/g, '')) * 100))
  })
}

test('invite link: make, copy and switch off', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void ((window as any).__copied = t) } })
  })
  await page.goto(`${T}/people`)
  await page.getByRole('button', { name: 'Invite' }).filter({ visible: true }).first().click()
  await editor(page).getByRole('button', { name: 'Make an invite link' }).click()
  await editor(page).getByRole('button', { name: 'Copy link' }).click()
  await expect.poll(() => page.evaluate(() => (window as any).__copied)).toContain('http://localhost:4173/join/LINKCODE1')
  await editor(page).getByRole('button', { name: 'Switch this link off' }).click()
  const confirm = page.getByRole('button', { name: /^(switch (it )?off|yes)/i })
  if (await confirm.count()) await confirm.last().click()
  await expect.poll(() => mock.writesTo('rpc/revoke_invitation').length).toBe(1)
  await expect(editor(page).getByRole('button', { name: 'Make an invite link' })).toBeVisible()
})

test('the organiser offers a free place to the waitlist', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/people`)
  await page.getByRole('tab', { name: /Waitlist/ }).click()
  await page.getByRole('button', { name: /^Offer/ }).first().click()
  await expect.poll(() => mock.writesTo('rpc/offer_waitlist_place').length).toBe(1)
  expect(mock.writesTo('rpc/offer_waitlist_place')[0].body.p_user_id).toBe(ID.wanda)
  await expect(page.getByRole('button', { name: /withdraw/i })).toBeVisible()
})

test('someone who has not replied is asked "Are you coming?" and can answer', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trips[0].capacity_limit = 10
  await page.goto(T)
  const card = page.getByTestId('are-you-coming-card')
  await expect(card).toBeVisible()
  await card.getByRole('button').first().click()
  const sheet = editor(page)
  await sheet.getByRole('button', { name: 'Next' }).click()
  // Saying yes is confirmed with a tick on the review step.
  await sheet.getByRole('checkbox', { name: /I'm in/ }).check()
  await sheet.getByRole('button', { name: "I'm in" }).click()
  await expect.poll(() => mock.writesTo('rest/trip_participants').length).toBe(1)
  expect(mock.writesTo('rest/trip_participants')[0].body).toMatchObject({ confirmation_status: 'confirmed' })
  await expect(card).toHaveCount(0)
})
