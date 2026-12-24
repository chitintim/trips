/** An itemised expense's empty list of people means "everyone" to the database, so what is saved must be the people the screen shows. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { PNG_1PX, parsedReceipt, type MockBackend } from '../support/mock'
import { openAddExpense, openDayGroups } from '../support/app'

const dialog = (page: Page) => page.getByRole('dialog').last()
const saveItems = (page: Page) => dialog(page).getByRole('button', { name: 'Save, then who had what' })
const chip = (page: Page, name: string) => dialog(page).getByRole('button', { name: new RegExp(name) })

async function openEdit(page: Page, mock: MockBackend, description: string) {
  mock.override({ match: (t) => t === 'rpc/reitemize_expense', status: 200, body: { kept_claims: 0, cleared_claims: 0, cleared_user_ids: [], reconfirm_user_ids: [], needs_link: true } })
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await openDayGroups(page)
  await page.getByRole('button', { name: new RegExp(description) }).filter({ visible: true }).first().click()
  await page.getByRole('dialog', { name: 'Expense' }).getByRole('button', { name: 'Edit' }).click()
}
/** The list each save sends: 'kept' = none, so the database keeps the stored one. */
const savedPeople = (mock: MockBackend) => mock.writesTo('rpc/reitemize_expense').filter((w) => !w.body.p_preview).map((w) => w.body.p_header.participant_ids ?? 'kept')

/** The saved receipt, tagged with someone who has since been removed from the trip. */
function removedPersonOnReceipt(mock: MockBackend) {
  mock.db.expense_allocation_links = []
  mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.gina)!.active = false
  mock.db.expenses.find((e) => e.id === ID.expReceipt)!.participant_ids = [ID.gina, ID.olive, ID.pat]
}

test('unticking everyone, the person who left included, turns Save off', async ({ page, mock }) => {
  removedPersonOnReceipt(mock)
  await openEdit(page, mock, 'Izakaya receipt')
  await chip(page, 'Gina Going \\(left the trip\\)').click()
  await chip(page, 'Olive Organiser').click()
  await chip(page, 'Pat Participant').click()
  // Fixable here: filled, what is missing is named under it, and a tap saves nothing.
  await expect(saveItems(page)).toHaveAttribute('data-incomplete', '')
  await saveItems(page).click()
  await expect(dialog(page).getByRole('alert').filter({ hasText: 'Choose at least one person.' })).toBeVisible()
  expect(mock.writesTo('rpc/reitemize_expense')).toHaveLength(0)
})

test('a person who left the trip is shown and stays on the receipt', async ({ page, mock }) => {
  removedPersonOnReceipt(mock)
  await openEdit(page, mock, 'Izakaya receipt')
  await expect(chip(page, 'Gina Going \\(left the trip\\)')).toBeVisible()
  await saveItems(page).click()
  await expect.poll(() => savedPeople(mock).length).toBe(1)
  expect(savedPeople(mock)[0]).toBe('kept')
})

test('a plain split among some people, itemised, saves those people and not everyone', async ({ page, mock }) => {
  mock.db.expenses.find((e) => e.id === ID.expTaxi)!.participant_ids = null
  await openEdit(page, mock, 'Airport taxi')
  await dialog(page).getByRole('button', { name: /Split equally/ }).click()
  await dialog(page).getByText('Itemised', { exact: true }).click()
  await dialog(page).getByPlaceholder('Item name').fill('Fare')
  await dialog(page).getByRole('textbox', { name: 'Line total' }).fill('30')
  await saveItems(page).click()
  // nobody owes anything for it until they say what they had: said first
  await page.getByRole('button', { name: 'Save anyway' }).click()
  await expect.poll(() => savedPeople(mock).length).toBe(1)
  expect([savedPeople(mock)[0]].flat().sort()).toEqual([ID.olive, ID.pat].sort())
})

test('removing the last line of a receipt with a tip says so instead of crashing', async ({ page, mock, problems }) => {
  const line = { line_number: 1, name_original: 'Ramen', name_english: 'Ramen', quantity: 1, unit_price: 20 }
  const data = parsedReceipt({
    subtotal: 20,
    total: 22,
    line_items: [{ ...line, subtotal: 20, tax_amount: 0, service_amount: 0, total_amount: 20 }],
    v2: {
      receipt: {
        vendor_name: 'Fixture Noodle Bar', receipt_date: null, currency: 'GBP', subtotal: 20, total: 22, tip: 2, tax: [], discounts: [], confidence: [],
        line_items: [{ ...line, line_total: 20, printed_field: 'line_total', discounts: [] }],
      },
      reconciliation: { reconciled: true },
    },
  })
  mock.override({ match: (t) => t === 'functions/parse-receipt', status: 200, body: { success: true, data } })
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await openAddExpense(page)
  await page.getByRole('button', { name: /Scan or attach a receipt/ }).click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Choose a photo or PDF' }).click()
  await (await chooser).setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1PX })
  await dialog(page).getByRole('button', { name: /Itemise · 1 item read/ }).click()
  await dialog(page).getByRole('button', { name: 'Remove line item' }).click()
  await expect(dialog(page).getByText('Add at least one item before you save.')).toBeVisible()
  await expect(saveItems(page)).toHaveAttribute('data-incomplete', '')
  expect(problems.pageErrors).toEqual([])
})
