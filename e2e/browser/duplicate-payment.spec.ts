/**
 * "Record a payment" when it is already on record: record_payment refuses before writing, and only the person's choice writes anything.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import type { MockBackend } from '../support/mock'

const EXISTING = '00000000-0000-4000-9000-00000000f001'

const refuse = (mock: MockBackend) =>
  mock.override({
    match: (t) => t === 'rpc/record_payment',
    status: 400,
    times: 1,
    body: { code: 'P0001', hint: 'possible_duplicate', message: 'This payment is already recorded', details: JSON.stringify({ id: EXISTING, status: 'marked_paid', recorded_by: ID.olive, recorded_by_name: 'Olive Organiser', recorded_at: new Date().toISOString() }) },
  })

async function record(page: Page, mock: MockBackend, theyPaid = false) {
  await signIn(page, mock, 'participant')
  // the payment on file, as the server holds it (read again before "the same one" says it is there)
  mock.db.settlements.push({ id: EXISTING, trip_id: ID.tripPlan, from_user_id: theyPaid ? ID.olive : ID.pat, to_user_id: theyPaid ? ID.pat : ID.olive, amount: 5, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: 'Cash', recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: null, created_at: new Date().toISOString(), created_by: ID.olive })
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: /Record a payment/ }).click()
  const sheet = page.getByRole('dialog')
  if (theyPaid) await sheet.getByRole('tab', { name: 'They paid me' }).click()
  await sheet.getByRole('combobox', { name: theyPaid ? 'Who paid you?' : 'Who did you pay?' }).selectOption(ID.olive)
  await sheet.getByLabel(/^Amount/).fill('5')
  refuse(mock)
  await sheet.locator('button[type="submit"]').click()
  await expect(sheet.getByText('Olive Organiser already recorded this payment')).toBeVisible()
  return sheet
}

const sent = (mock: MockBackend) => mock.writesTo('rpc/record_payment').map((w) => w.body as { p_client_id: string; p_ask_duplicate: boolean; p_amount: number })

test('"It’s the same one": nothing more is written and nobody is emailed', async ({ page, mock }) => {
  const sheet = await record(page, mock)
  await expect(sheet).toContainText('It is waiting for Olive to confirm it.')
  await sheet.getByRole('button', { name: 'It’s the same one' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(sent(mock)).toHaveLength(1)
  expect(sent(mock)[0].p_ask_duplicate).toBe(true)
  expect(mock.writesTo('functions/payment-notice')).toHaveLength(0)
})

test('"It’s the same one" as the receiver confirms it in one tap', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/set_payment_status', body: { payment: { id: EXISTING, status: 'confirmed', from_user_id: ID.olive, to_user_id: ID.pat }, changed: true } })
  const sheet = await record(page, mock, true)
  await sheet.getByRole('button', { name: 'It’s the same one' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(sent(mock)).toHaveLength(1)
  expect(mock.writesTo('rpc/set_payment_status')[0].body).toMatchObject({ p_settlement_id: EXISTING, p_from: 'marked_paid', p_to: 'confirmed' })
})

test('"Record anyway": a second record under a new id, then the receiver is asked', async ({ page, mock }) => {
  const sheet = await record(page, mock)
  await sheet.getByRole('button', { name: 'Record anyway' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const [first, second] = sent(mock)
  expect(second.p_ask_duplicate).toBe(false)
  expect(second.p_client_id).not.toBe(first.p_client_id)
  await expect.poll(() => mock.writesTo('functions/payment-notice').length).toBe(1)
})

test('changing the amount clears the question, and the new figure is recorded under a new id', async ({ page, mock }) => {
  const sheet = await record(page, mock)
  await sheet.getByLabel(/^Amount/).fill('6')
  await expect(sheet.getByText('already recorded this payment')).toHaveCount(0)
  await sheet.locator('button[type="submit"]').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const [first, second] = sent(mock)
  expect(second.p_amount).toBe(6)
  expect(second.p_client_id).not.toBe(first.p_client_id)
})
