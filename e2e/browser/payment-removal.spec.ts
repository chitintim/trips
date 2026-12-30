/**
 * Removing a confirmed payment recorded by hand: the receiver and an organiser may, the payer may not (ruling 181/2; the database's side is tested in supabase/tests).
 * Against the mock: the signed-in participant is Pat, Olive organises.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import type { MockBackend } from '../support/mock'

const PAYMENT = '00000000-0000-4000-9000-00000000d001'
const recorded = (mock: MockBackend, from: string, to: string) => {
  const at = new Date().toISOString()
  mock.db.settlements.push({ id: PAYMENT, trip_id: ID.tripPlan, from_user_id: from, to_user_id: to, amount: 7, currency: 'GBP', status: 'confirmed', notes: null, payment_method: 'Cash', recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: at, created_at: at, created_by: from })
}
const open = async (page: Page, mock: MockBackend) => {
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'My payment details' })).toBeVisible()
}
const card = (page: Page) => page.locator(`#settlement-${PAYMENT}`)
const remove = (page: Page) => card(page).getByRole('button', { name: /^Remove this payment/ })

test('the payer of a confirmed payment is told who can remove it, and offered nothing', async ({ page, mock }) => {
  recorded(mock, ID.pat, ID.olive)
  await open(page, mock)
  await expect(card(page)).toContainText('Olive Organiser has received it. Olive Organiser or an organiser can remove it.')
  await expect(remove(page)).toHaveCount(0)
})

test('the receiver removes it, and it leaves the screen', async ({ page, mock }) => {
  recorded(mock, ID.olive, ID.pat)
  await open(page, mock)
  mock.override({ match: (t) => t === 'rpc/delete_recorded_payment', status: 200, body: { removed: true, already: false, was_status: 'confirmed' } })
  await remove(page).click()
  const confirm = page.getByRole('dialog', { name: 'Remove this payment?' })
  await expect(confirm).toContainText('you have already received it')
  mock.db.settlements = mock.db.settlements.filter((s) => s.id !== PAYMENT)
  await confirm.getByRole('button', { name: 'Remove payment' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByText('Payment removed')).toBeVisible()
  expect(mock.writesTo('rpc/delete_recorded_payment').map((w) => w.body)).toEqual([{ p_settlement_id: PAYMENT }])
})

test('a refusal from the database is a sentence', async ({ page, mock }) => {
  recorded(mock, ID.olive, ID.pat)
  await open(page, mock)
  mock.override({ match: (t) => t === 'rpc/delete_recorded_payment', status: 400, body: { code: '42501', hint: 'not_allowed', message: 'You cannot remove this payment. Ask an organiser.' } })
  await remove(page).click()
  await page.getByRole('dialog', { name: 'Remove this payment?' }).getByRole('button', { name: 'Remove payment' }).click()
  await expect(card(page).getByRole('alert')).toHaveText("You can't remove this payment. Ask an organiser.")
})

test('an organiser is offered no way to confirm a payment they paid, and is told who confirms it (ruling 182)', async ({ page, mock }) => {
  const at = new Date().toISOString()
  mock.db.settlements.push({ id: PAYMENT, trip_id: ID.tripPlan, from_user_id: ID.olive, to_user_id: ID.pat, amount: 7, currency: 'GBP', status: 'marked_paid', notes: null, payment_method: 'Cash', recorded_adhoc: true, receipt_disputed_at: null, last_retracted_at: null, settled_at: at, created_at: at, created_by: ID.olive })
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(card(page)).toContainText("You can't confirm your own payment. Pat")
  await expect(card(page).getByRole('button', { name: /behalf|received/i })).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: /Olive Organiser to Pat/ })).toHaveCount(0)
})
