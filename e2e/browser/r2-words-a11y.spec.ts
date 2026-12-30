/** Where the focus goes when the control somebody used goes away: the two readings of an amount, and a deleted booking. */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import type { MockBackend } from '../support/mock'
import { openAdd, openAddExpense } from '../support/app'

const T = `/${ID.tripPlan}`
const editor = (page: Page) => page.getByRole('dialog').last()
const said = (page: Page) => editor(page).locator('[data-announcer]')

async function money(page: Page, mock: MockBackend) {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
}

async function tools(page: Page, mock: MockBackend) {
  await signIn(page, mock)
  await page.goto(`${T}?tab=console`)
  const sheet = page.getByRole('dialog', { name: 'Organiser tools' })
  await sheet.getByRole('radio', { name: 'Bookings' }).or(sheet.getByRole('tab', { name: 'Bookings' })).or(sheet.getByRole('button', { name: 'Bookings' })).first().click()
  return sheet
}

test('the two readings of an expense: said when they appear, and the focus goes back to the box', async ({ page, mock }) => {
  await money(page, mock)
  await openAddExpense(page)
  const amount = editor(page).getByRole('textbox', { name: 'Amount', exact: true })
  await amount.fill('1,000')
  await expect(said(page)).toContainText('Which amount did you mean?')
  await editor(page).getByRole('group', { name: 'Which amount did you mean?' }).getByRole('button').first().press('Enter')
  await expect(amount).toBeFocused()
  await expect(editor(page).getByRole('group', { name: 'Which amount did you mean?' })).toHaveCount(0)
  // and the spoken question is not left in the sheet for a screen reader to come across
  await expect(said(page)).toHaveText('')
})

test('the two readings on a recorded payment: the focus goes back to its amount', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: /Record a payment/ }).click()
  const amount = editor(page).getByLabel(/^Amount/)
  await amount.fill('1,000')
  await editor(page).getByRole('group', { name: 'Which amount did you mean?' }).getByRole('button').first().press('Enter')
  await expect(amount).toBeFocused()
})

test('the two readings on a booking, then the booking is deleted: the focus is never left on the page behind', async ({ page, mock }) => {
  const stamp = new Date().toISOString()
  mock.db.bookings.push({ id: '00000000-0000-4000-8000-000000000910', trip_id: ID.tripPlan, title: 'Ferry', status: 'reserved', vendor: null, confirmation_ref: null, amount: null, currency: 'GBP', booking_date: day(61), end_date: null, notes: null, option_id: null, expense_id: null, timeline_event_id: null, place_id: null, document_url: null, refundable: false, cancellation_deadline: null, created_at: stamp, updated_at: stamp })
  const sheet = await tools(page, mock)
  await sheet.getByRole('button', { name: 'Edit Ferry' }).click()
  const form = page.getByRole('dialog', { name: 'Edit booking' })
  const amount = form.getByLabel(/^Amount$/)
  await amount.fill('1,250')
  await form.getByRole('group', { name: 'Which amount did you mean?' }).getByRole('button').first().press('Enter')
  await expect(amount).toBeFocused()

  await form.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete this booking?' }).getByRole('button', { name: 'Delete booking' }).click()
  await expect(page.getByText('Booking deleted')).toBeVisible()
  await expect(sheet.getByText('No bookings yet.')).toBeVisible()
  // Long enough for the list to be read again and the row to have gone.
  await page.waitForTimeout(800)
  await expect(sheet.getByRole('heading', { name: 'Organiser tools' })).toBeFocused()
})

/** Types an amount that could be two into `box`, takes the first reading with the keyboard, and expects the focus back in the box. */
async function pickReading(page: Page, box: Locator) {
  await box.fill('1,000')
  await editor(page).getByRole('group', { name: /^Which / }).getByRole('button').first().press('Enter')
  await expect(box).toBeFocused()
}

test('the two readings for money back on a saved expense', async ({ page, mock }) => {
  const expense = mock.db.expenses.find((e) => !mock.db.expense_line_items.some((l) => l.expense_id === e.id) && e.currency === 'GBP')!
  await signIn(page, mock)
  await page.goto(`${T}/money?expense=${expense.id}`)
  await page.getByRole('dialog', { name: 'Expense', exact: true }).getByRole('button', { name: 'Edit' }).click()
  await editor(page).getByRole('button', { name: 'Got some money back?' }).click()
  await pickReading(page, editor(page).getByRole('textbox', { name: 'How much came back?' }))
})

test('the two readings for the rough cost of a new trip', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto('/')
  await page.getByRole('button', { name: 'New trip' }).filter({ visible: true }).first().click()
  await editor(page).getByLabel(/^Trip name/).fill('Japow')
  await editor(page).getByLabel(/^Location/).fill('Niseko')
  await editor(page).getByRole('button', { name: 'Next' }).click()
  await editor(page).getByLabel(/^Start date/).fill(day(300))
  await editor(page).getByLabel(/^End date/).fill(day(307))
  await editor(page).getByRole('button', { name: 'Next' }).click()
  await pickReading(page, editor(page).getByLabel(/^Rough cost/))
})

test('the two readings for the cost of a plan entry, under the whole row', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan?open=item:${ID.event}`)
  await editor(page).getByRole('button', { name: /^Edit/ }).first().click()
  await pickReading(page, editor(page).getByLabel(/^Cost \(optional\)/))
})

test('the two readings for the rough cost in the reply settings', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}?tab=people`)
  await page.getByRole('button', { name: /^Replies and places/ }).filter({ visible: true }).first().click()
  await editor(page).getByRole('button', { name: 'More' }).click()
  await pickReading(page, editor(page).getByLabel(/^Rough cost/))
})

// The rest of the places the readings turn up.
test('the two readings for a new option’s price and its group totals', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('button', { name: /^Where are we staying/ }).first().click()
  await editor(page).getByRole('button', { name: /^Manage/ }).first().click()
  await editor(page).getByRole('button', { name: 'Add option' }).click()
  await pickReading(page, editor(page).getByRole('textbox', { name: /^Total price/ }))
  await editor(page).getByRole('radio', { name: 'Depends on group size' }).check()
  await editor(page).getByRole('button', { name: 'Add a size' }).click()
  await pickReading(page, editor(page).getByLabel('Total price', { exact: true }).first())
})

test('the two readings for the prices of an own-choice option and its variants', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('button', { name: /^Which activities/ }).first().click()
  await editor(page).getByRole('button', { name: /^Manage/ }).first().click()
  await editor(page).getByRole('button', { name: 'Add option' }).click()
  await pickReading(page, editor(page).getByLabel(/^Price per day \(optional\)/))
  await editor(page).getByRole('button', { name: 'Add a variant' }).click()
  await pickReading(page, editor(page).getByRole('textbox', { name: 'Flat price', exact: true }))
})

test('the two readings for the cost of something added to the plan', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await openAdd(page, 'Something that’s happening')
  await editor(page).getByRole('button', { name: 'More options' }).click()
  await pickReading(page, editor(page).getByRole('textbox', { name: 'Cost', exact: true }))
})

test('the two readings for a payment made in another currency', async ({ page, mock }) => {
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  // euros, which have pence: "1,000" yen can only be a thousand, so nothing is asked about it
  Object.assign(taxi, { currency: 'EUR', amount: 6000, fx_rate: 0.005, base_currency_amount: 30 })
  mock.db.expense_splits.filter((s) => s.expense_id === ID.expTaxi).forEach((s) => Object.assign(s, { amount: 3000 }))
  await signIn(page, mock, 'participant')
  await page.goto(`${T}/money`)
  await page.getByRole('button', { name: /Record a payment/ }).click()
  await editor(page).getByRole('button', { name: 'Paid in another currency?' }).click()
  await pickReading(page, editor(page).getByLabel('I paid €'))
})

test('the two readings for an itemised line and its unit price', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await openAddExpense(page)
  await editor(page).getByRole('button', { name: /Split equally/ }).click()
  await editor(page).getByText('Itemised', { exact: true }).click()
  await editor(page).getByPlaceholder('Item name').fill('Fare')
  await pickReading(page, editor(page).getByRole('textbox', { name: 'Line total' }))
  await pickReading(page, editor(page).getByRole('textbox', { name: /^Unit price/ }))
})

test('the two readings for a custom share typed before the currency changed', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(`${T}/money`)
  await openAddExpense(page)
  const currency = async (code: string) => {
    await editor(page).getByRole('button', { name: /^Currency: / }).click()
    await editor(page).getByRole('textbox', { name: 'Search currency' }).fill(code)
    await editor(page).getByRole('button', { name: new RegExp(`^(?!Use )(?!Currency).*${code}`) }).last().click()
  }
  // typed in pounds, where "1,000" could be a thousand or one, and not answered before the currency changes: asked under the share then
  await editor(page).getByRole('textbox', { name: 'Amount', exact: true }).fill('3000')
  await editor(page).getByRole('button', { name: /^Split (equally|by) / }).click()
  await editor(page).getByText('Custom', { exact: true }).click()
  const share = editor(page).getByRole('textbox', { name: /^Amount for / }).first()
  await share.fill('1,000')
  await currency('EUR')
  await editor(page).getByRole('group', { name: /^Which amount did you mean for / }).getByRole('button').first().press('Enter')
  await expect(share).toBeFocused()
})
