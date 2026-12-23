/** A receipt read in one currency must never be saved as the same figures under another without the person saying which was meant. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { PNG_1PX, parsedReceipt, type MockBackend } from '../support/mock'

const dialog = (page: Page) => page.getByRole('dialog').last()

const line = { line_number: 1, name_original: 'Ramen', name_english: 'Ramen', quantity: 1, unit_price: 2000 }
const yen = () =>
  parsedReceipt({
    currency: 'JPY',
    subtotal: 2000,
    total: 2000,
    line_items: [{ ...line, subtotal: 2000, tax_amount: 0, service_amount: 0, total_amount: 2000 }],
    v2: {
      receipt: {
        vendor_name: 'Fixture Noodle Bar', receipt_date: null, currency: 'JPY', subtotal: 2000, total: 2000, tax: [], discounts: [], confidence: [],
        line_items: [{ ...line, line_total: 2000, printed_field: 'line_total', discounts: [] }],
      },
      reconciliation: { reconciled: true },
    },
  })

/** Money, Add expense, Scan a receipt (read as ¥2,000), then change the currency to pounds and the amount to 10. */
async function scanThenChoosePounds(page: Page, mock: MockBackend) {
  mock.override({ match: (t) => t === 'functions/parse-receipt', status: 200, body: { success: true, data: yen() } })
  mock.override({ match: (t) => t === 'rpc/create_itemised_expense', body: { id: ID.expReceipt, code: 'CLAIMABC', description: 'x', replayed: false } })
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Add expense' }).filter({ visible: true }).first().click()
  await dialog(page).getByRole('button', { name: /Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
  const amount = dialog(page).getByRole('textbox', { name: 'Amount' })
  await expect(amount).toHaveValue(/^2,?000$/, { timeout: 15_000 })
  await dialog(page).getByRole('button', { name: /^Currency: JPY/ }).click()
  await dialog(page).getByRole('textbox', { name: 'Search currency' }).fill('GBP')
  await dialog(page).getByRole('button', { name: /^GBP/ }).last().click()
  await typeAmount(page, '10')
}

/** Type over the amount. The box is focused first: leaving it groups the digits, and focusing it again rewrites them. */
async function typeAmount(page: Page, text: string) {
  const amount = dialog(page).getByRole('textbox', { name: 'Amount' })
  await amount.click()
  await expect(amount).toBeFocused()
  await amount.fill(text)
  await expect(amount).toHaveValue(text)
}

const itemise = (page: Page) => dialog(page).getByRole('button', { name: /Itemise · 1 item read/ })
const saveItems = (page: Page) => dialog(page).getByRole('button', { name: 'Save, then who had what' })
/** The one call that writes an itemised expense: the expense and its lines. */
const written = (mock: MockBackend) => mock.writesTo('rpc/create_itemised_expense').map((w) => w.body)

test('changing the scanned currency asks which was meant and writes nothing until answered', async ({ page, mock }) => {
  await scanThenChoosePounds(page, mock)
  await expect(dialog(page).getByText('The receipt was read as ¥2,000. You chose pounds.')).toBeVisible()
  await itemise(page).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Choose the currency first.' })).toBeVisible()
  await expect(saveItems(page)).toHaveCount(0)
  await dialog(page).getByRole('textbox', { name: 'Amount' }).press('Enter')
  expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
  expect(written(mock)).toHaveLength(0)
})

test('keep the numbers: the items screen shows pounds and pounds are saved', async ({ page, mock }) => {
  await scanThenChoosePounds(page, mock)
  await dialog(page).getByRole('button', { name: 'The receipt is in pounds: keep the numbers — £2,000.00' }).click()
  await itemise(page).click()
  await expect(dialog(page).getByText('£2,000.00').first()).toBeVisible()
  await saveItems(page).click()
  await expect.poll(() => written(mock).length).toBe(1)
  const body = JSON.stringify(written(mock)[0])
  expect(body).toContain('"amount":2000')
  expect(body).toContain('"currency":"GBP"')
  expect(body).toContain('"total_amount":2000')
})

test('keep it in yen: yen are saved', async ({ page, mock }) => {
  await scanThenChoosePounds(page, mock)
  await dialog(page).getByRole('button', { name: 'Keep it in yen — ¥2,000' }).click()
  await itemise(page).click()
  await expect(dialog(page).getByText('¥2,000').first()).toBeVisible()
  await saveItems(page).click()
  await expect.poll(() => written(mock).length).toBe(1)
  const body = JSON.stringify(written(mock)[0])
  expect(body).toContain('"amount":2000')
  expect(body).toContain('"currency":"JPY"')
  expect(body).toContain('"total_amount":2000')
})

const question = (page: Page) => dialog(page).getByRole('group', { name: 'Which currency?' })

/** Every control in the question, as drawn: at least 44 by 44. */
async function measure(page: Page) {
  const buttons = await question(page).getByRole('button').all()
  const sizes: Array<[string, number, number]> = []
  for (const b of buttons) {
    const box = (await b.boundingBox())!
    sizes.push([(await b.textContent())!, Math.round(box.width * 10) / 10, Math.round(box.height * 10) / 10])
  }
  return sizes
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 320]) {
    test(`the currency question's controls are 44px or more at ${width}px, ${scheme}, three answers and a rounding`, async ({ page, mock }, info) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.setViewportSize({ width, height: 700 })
      await scanThenChoosePounds(page, mock)
      await expect(question(page).getByRole('button')).toHaveText([
        'The receipt is in pounds: keep the numbers — £2,000.00',
        'Use what I typed — £10.00, without the 1 item',
        'Keep it in yen — ¥2,000',
      ])
      const sizes = await measure(page)
      // Then pennies that yen cannot hold: the list, and the second tap that agrees to it.
      await question(page).getByRole('button', { name: /^Keep it in yen/ }).click()
      await typeAmount(page, '12.50')
      await dialog(page).getByRole('button', { name: /^Currency: JPY/ }).click()
      await dialog(page).getByRole('textbox', { name: 'Search currency' }).fill('GBP')
      await dialog(page).getByRole('button', { name: /^GBP/ }).last().click()
      await question(page).getByRole('button', { name: /keep the numbers/ }).click()
      await typeAmount(page, '12.50')
      await dialog(page).getByRole('button', { name: /^Currency: GBP/ }).click()
      await dialog(page).getByRole('textbox', { name: 'Search currency' }).fill('JPY')
      await dialog(page).getByRole('button', { name: /^JPY/ }).last().click()
      await question(page).getByRole('button', { name: /keep the numbers/ }).first().click()
      await expect(question(page).getByRole('button', { name: /^Yes, round them/ })).toBeVisible()
      sizes.push(...(await measure(page)))
      for (const [name, w, h] of sizes) {
        expect(w, name).toBeGreaterThanOrEqual(44)
        expect(h, name).toBeGreaterThanOrEqual(44)
      }
      info.annotations.push({ type: 'sizes', description: JSON.stringify(sizes) })
      if (process.env.PRINT_SIZES) console.log(`SIZES ${info.project.name} ${width} ${scheme} ${JSON.stringify(sizes)}`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
      expect(written(mock)).toHaveLength(0)
    })
  }
}

test('"Use what I typed" leaves the item out, says so, and Undo brings the question back', async ({ page, mock }) => {
  await scanThenChoosePounds(page, mock)
  await question(page).getByRole('button', { name: /^Use what I typed — £10\.00, without the 1 item$/ }).click()
  await expect(dialog(page).getByText('The 1 item in yen is left out.')).toBeVisible()
  await expect(question(page)).toHaveCount(0)
  await dialog(page).getByRole('button', { name: 'Undo' }).click()
  await expect(question(page)).toBeVisible()
  await question(page).getByRole('button', { name: /^Keep it in yen/ }).click()
  await itemise(page).click()
  await expect(dialog(page).getByText('¥2,000').first()).toBeVisible()
})
