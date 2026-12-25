/**
 * Settle up, to the end: "I've paid this", why this person, reminders and other messages, closing the books, and what happens when somebody else acts while it is open.
 * Against the mock: in the fixture trip Pat owes Olive £15.00 and Gina owes Olive £30.00.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import type { MockBackend } from '../support/mock'

const open = async (page: Page, mock: MockBackend, who: 'participant' | 'organiser' = 'participant') => {
  await signIn(page, mock, who)
  await page.goto(`/${ID.tripPlan}/money`)
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'My payment details' })).toBeVisible()
}

const handles = (mock: MockBackend) => {
  mock.db.payment_handles = [{ user_id: ID.olive, handles: { uk_sort_code: '123456', uk_account_number: '12345678' }, added_at: '2025-12-01T10:00:00Z', changed_at: '2026-01-03T10:00:00Z' }]
}

const question = (page: Page) => page.getByRole('region', { name: 'Did you pay?' })
const records = (mock: MockBackend) => mock.writesTo('rpc/record_payment').map((w) => w.body as Record<string, unknown>)

/** Gina pays something for Pat: now "fewest payments" sends all of Pat's money to Olive. */
function ginaPaysForPat(mock: MockBackend, amount = 20) {
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  const id = '00000000-0000-4000-9000-00000000e901'
  mock.db.expenses.push({ ...taxi, id, paid_by: ID.gina, description: 'Lift passes', amount, base_currency_amount: amount, participant_ids: [ID.pat] })
  mock.db.expense_splits.push({ ...mock.db.expense_splits.find((s) => s.expense_id === ID.expTaxi)!, id: '00000000-0000-4000-9000-00000000e902', expense_id: id, user_id: ID.pat, amount, base_currency_amount: amount })
}

/** What the share sheet would send: the message in the box. */
const message = (page: Page) => page.getByRole('textbox', { name: 'Message' })

test('"I\'ve paid this" then "Yes": two taps, one payment with the row\'s person and amount, even on a double tap', async ({ page, mock }) => {
  handles(mock)
  await open(page, mock)
  const paid = page.getByRole('button', { name: "I've paid this" })
  await expect(paid).toHaveCount(1)
  await expect(question(page)).toHaveCount(0)
  await paid.click()
  await expect(question(page)).toContainText('Did you pay Olive Organiser £15.00?')
  await question(page).getByRole('button', { name: 'Yes, mark as paid' }).dblclick()
  await expect.poll(() => records(mock).length).toBe(1)
  await expect(question(page)).toHaveCount(0)
  expect(records(mock)).toHaveLength(1)
  expect(records(mock)[0]).toMatchObject({ p_to_user: ID.olive, p_amount: 15, p_method: 'Bank transfer', p_ask_duplicate: true, p_from_user: null })
})

test('"Change the details" opens the record form filled in', async ({ page, mock }) => {
  await open(page, mock)
  await page.getByRole('button', { name: "I've paid this" }).click()
  await question(page).getByRole('button', { name: 'Change the details' }).click()
  const sheet = page.getByRole('dialog', { name: 'Record a payment' })
  await expect(sheet.getByRole('combobox', { name: 'Who did you pay?' })).toHaveValue(ID.olive)
  await expect(sheet.getByLabel(/^Amount/)).toHaveValue('15.00')
  await expect(sheet.getByRole('combobox', { name: 'How was it paid?' })).toHaveValue('Bank transfer')
  await expect(sheet.getByRole('region', { name: 'Did you pay?' })).toHaveCount(0)
  expect(records(mock)).toHaveLength(0)
})

test('copying the amount asks nothing until the person comes back', async ({ page, mock }) => {
  handles(mock)
  await open(page, mock)
  await page.getByRole('button', { name: 'Copy amount £15.00' }).click()
  await expect(question(page)).toHaveCount(0)
  await page.reload()
  await expect(question(page)).toContainText('£15.00')
  expect(records(mock)).toHaveLength(0)
})

test('somebody adds an expense meanwhile: the question keeps the copied amount and says what it is now', async ({ page, mock }) => {
  handles(mock)
  await open(page, mock)
  await page.getByRole('button', { name: 'Copy amount £15.00' }).click()
  ginaPaysForPat(mock)
  await page.reload()
  await page.getByRole('button', { name: 'Settle up', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Copy amount £35.00' })).toBeVisible()
  await expect(question(page)).toContainText('Did you pay Olive Organiser £15.00?')
  await expect(question(page)).toContainText('The amount has changed to £35.00 since.')
  await page.getByRole('button', { name: "I've paid this" }).click()
  await question(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
  await expect.poll(() => records(mock).length).toBe(1)
  expect(records(mock)[0]).toMatchObject({ p_amount: 15 })
})

test('the person owed records it at the same moment: the duplicate question, and nothing more is written', async ({ page, mock }) => {
  await open(page, mock)
  await page.getByRole('button', { name: "I've paid this" }).click()
  mock.override({
    match: (t) => t === 'rpc/record_payment',
    status: 400,
    times: 1,
    body: { code: 'P0001', hint: 'possible_duplicate', message: 'This payment is already recorded', details: JSON.stringify({ id: '00000000-0000-4000-9000-00000000f001', status: 'confirmed', recorded_by: ID.olive, recorded_by_name: 'Olive Organiser', recorded_at: new Date().toISOString() }) },
  })
  await question(page).getByRole('button', { name: 'Yes, mark as paid' }).click()
  await expect(question(page)).toContainText('Olive Organiser already recorded this payment')
  expect(records(mock)).toHaveLength(1)
})

test('with no connection "I\'ve paid this" is there, unavailable, and says why', async ({ page, context, mock }) => {
  await open(page, mock)
  const paid = page.getByRole('button', { name: "I've paid this" })
  await expect(paid).not.toHaveAttribute('aria-disabled', 'true')
  await context.setOffline(true)
  await expect(paid).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByRole('dialog').getByText('Needs signal').first()).toBeVisible()
  await context.setOffline(false)
})

test('why this person: the sentence, and the person-by-person figures under it, closed', async ({ page, mock }) => {
  ginaPaysForPat(mock)
  await open(page, mock)
  await expect(page.getByText('Payments are combined so there are fewer of them, which is why you may be paying somebody you don\'t owe directly. Your total is the same.')).toBeVisible()
  await expect(page.getByText('You can pay now. If expenses change later, only the difference is left.')).toBeVisible()
  const without = page.getByRole('button', { name: "What you'd pay person by person" })
  await expect(without).toHaveAttribute('aria-expanded', 'false')
  await without.click()
  await expect(page.getByRole('dialog').getByText('£20.00')).toBeVisible()
  await expect(page.getByRole('dialog').getByText('1 other payment')).toBeVisible()
})

test('nothing differs: nothing is said', async ({ page, mock }) => {
  await open(page, mock)
  await expect(page.getByText(/fewer payments, and your total is the same|Payments are combined/)).toHaveCount(0)
})

test('the payee sends a reminder in two taps from Money, and copies who pays whom', async ({ page, mock }) => {
  handles(mock)
  await page.clock.setFixedTime(new Date('2027-01-11T12:00:00Z'))
  mock.clock = '2027-01-11T12:00:00Z'
  await open(page, mock, 'organiser')
  // The message says whether my details are in the app, so they have to have arrived before it is written.
  await expect(page.getByRole('dialog').getByRole('button', { name: 'My payment details' })).toContainText('Bank')
  await page.getByRole('button', { name: 'Send a reminder' }).first().click()
  const origin = new URL(page.url()).origin
  await expect(message(page)).toHaveValue(`Hi Gina, when you get a moment, could you send me £30.00 for Alpine Planning? My payment details are in the app.\n${origin}/${ID.tripPlan}?open=settle`)
  await page.getByRole('dialog', { name: 'Remind Gina' }).getByRole('button', { name: 'Close' }).click()

  await page.getByRole('button', { name: 'Copy who pays whom' }).click()
  await expect(message(page)).toHaveValue(`Alpine Planning, who pays whom as of 11 Jan:\nGina pays Olive £30.00\nPat pays Olive £15.00\nAlready paid? Mark it in the app and it drops off the list.\n${origin}/${ID.tripPlan}?open=settle`)
  expect(mock.writes.filter((w) => /settlement|record_payment|payment/.test(w.target))).toEqual([])
})

test('somebody who cannot freeze can ask, in a ready message', async ({ page, mock }) => {
  await open(page, mock)
  await expect(page.getByText('Once everything is in, Olive freezes balances, so the amounts stay put. You can pay before that.')).toBeVisible()
  await expect(page.getByRole('tablist', { name: 'Fewest payments' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Ask them' }).click()
  await expect(message(page)).toHaveValue(`Hi Olive, I think everything is in for Alpine Planning. If you agree, could you tap Freeze balances in Settle up? Then the amounts stay put while we all pay.\n${new URL(page.url()).origin}/${ID.tripPlan}?open=settle`)
})

test('a finished trip that is not square shows the three steps', async ({ page, mock }) => {
  const trip = mock.db.trips.find((t) => t.id === ID.tripPlan)!
  Object.assign(trip, { start_date: '2020-01-01', end_date: '2020-01-08' })
  await open(page, mock, 'organiser')
  const steps = page.getByRole('region', { name: "What's left to settle" })
  await expect(steps.getByRole('listitem')).toHaveCount(3)
  await expect(steps).toContainText('1 Everybody picks what they had')
  await expect(steps).toContainText('2 Freeze balances')
  await expect(steps).toContainText('0 of 2 done')
  await expect(steps.getByRole('button', { name: 'Freeze balances' })).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Freeze balances' })).toHaveCount(1)
})

test('record a payment opens with my payment filled in, and takes another currency', async ({ page, mock }) => {
  const taxi = mock.db.expenses.find((e) => e.id === ID.expTaxi)!
  Object.assign(taxi, { currency: 'JPY', amount: 6000, fx_rate: 0.005, base_currency_amount: 30 })
  mock.db.expense_splits.filter((s) => s.expense_id === ID.expTaxi).forEach((s) => Object.assign(s, { amount: 3000 }))
  await open(page, mock)
  await page.getByRole('dialog').getByRole('button', { name: 'Record a payment' }).click()
  const sheet = page.getByRole('dialog', { name: 'Record a payment' })
  await expect(sheet.getByRole('combobox', { name: 'Who did you pay?' })).toHaveValue(ID.olive)
  await expect(sheet.getByLabel(/^Amount/)).toHaveValue('15.00')
  await sheet.getByRole('button', { name: 'Paid in another currency?' }).click()
  await sheet.getByLabel('I paid ¥').fill('7000')
  await expect(sheet.getByLabel(/^Amount/)).toHaveValue('35.00')
  await sheet.getByLabel('I paid ¥').fill('5000')
  await expect(sheet.getByLabel(/^Amount/)).toHaveValue('25.00')
  await expect(sheet.getByLabel('Note (optional)')).toHaveValue('¥5,000 in cash')
  await sheet.locator('button[type="submit"]').click()
  await expect.poll(() => records(mock).length).toBe(1)
  expect(records(mock)[0]).toMatchObject({ p_to_user: ID.olive, p_amount: 25, p_note: '¥5,000 in cash', p_method: 'Cash' })
})

for (const width of [390, 320]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`at ${width}px ${scheme}: no sideways scroll, targets 44px`, async ({ page, mock }) => {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: scheme })
      handles(mock)
      ginaPaysForPat(mock)
      Object.assign(mock.db.trips.find((t) => t.id === ID.tripPlan)!, { start_date: '2020-01-01', end_date: '2020-01-08' })
      const check = async () => {
        await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => null))))
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        const small = await page.getByRole('dialog').last().evaluate((sheet) =>
          [...sheet.querySelectorAll('button, a[href]')]
            .map((el) => ({ text: el.textContent?.trim() || el.getAttribute('aria-label') || '', box: el.getBoundingClientRect() }))
            .filter((t) => t.box.width > 0 && (t.box.height < 43.5 || t.box.width < 43.5))
            .map((t) => `${t.text} ${Math.round(t.box.width)}x${Math.round(t.box.height)}`)
        )
        expect(small).toEqual([])
      }
      await open(page, mock)
      await page.getByRole('button', { name: "I've paid this" }).click()
      await expect(question(page)).toBeVisible()
      await check()
      await page.getByRole('button', { name: 'Ask them' }).click()
      await expect(message(page)).toBeVisible()
      await check()
    })
  }
}
