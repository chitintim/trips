/**
 * A person is never refused because of their OWN earlier action: a claim, "That's everything" or sharing the leftovers moves the expense's version, so the
 * editor must open on a fresh copy, not the cached list. The list is held back after the action to make a cached copy the one at hand.
 */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, CLAIM_CODE } from '../support/test'
import type { MockBackend } from '../support/mock'
import { openDayGroups } from '../support/app'

const receipt = (mock: MockBackend) => mock.db.expenses.find((e) => e.id === ID.expReceipt)!
const sheet = (page: Page) => page.getByRole('dialog').last()

/** In-app navigation: a page load would throw the cached list away. */
const go = (page: Page, path: string) =>
  page.evaluate((to) => {
    window.history.pushState({}, '', to)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, path)

/** Money (the list is now cached), then Who had what for the receipt. */
async function moneyThenClaim(page: Page, mock: MockBackend) {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await openDayGroups(page)
  await go(page, `/claim/${CLAIM_CODE}`)
  await expect(page.getByText('Yakitori').first()).toBeVisible()
  mock.override({ match: (t, m) => t === 'rest/expenses' && m === 'GET', delay: 700 })
}

/** An itemised receipt is edited from Who had what ("Edit items"): the money list mounts again with its cached copy. */
async function editItems(page: Page) {
  await page.getByRole('radio', { name: 'Who had what' }).or(page.getByRole('tab', { name: 'Who had what' })).or(page.getByRole('button', { name: 'Who had what', exact: true })).first().click()
  await page.getByRole('button', { name: 'Edit items' }).click()
  await expect(sheet(page).getByRole('button', { name: 'Save, then who had what' })).toBeVisible()
}

const refused = (page: Page) => page.getByText(/Someone else changed this expense/)
const saved = (mock: MockBackend) => mock.writesTo('rpc/reitemize_expense').filter((w) => !w.body.p_preview)

async function saveItemsFirstTime(page: Page, mock: MockBackend) {
  await sheet(page).getByRole('button', { name: 'Save, then who had what' }).click()
  // a receipt with claims or answers on it asks before it saves
  const confirm = page.getByRole('button', { name: /^(Save and|Yes|Continue|Clear)/ })
  const done = page.getByText('Itemised expense updated')
  await expect(confirm.or(done).first()).toBeVisible()
  if (await confirm.count()) await confirm.first().click()
  await expect(done).toBeVisible()
  await expect(refused(page)).toHaveCount(0)
  expect(saved(mock)).toHaveLength(1)
}

test('claim, then Edit items: the first save goes through', async ({ page, mock }) => {
  await moneyThenClaim(page, mock)
  await page.getByRole('button', { name: /increase|add one|\+/i }).first().click()
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect.poll(() => mock.writesTo('rpc/set_my_receipt_claims').length).toBe(1)
  await editItems(page)
  await saveItemsFirstTime(page, mock)
})

/** The receipt is out at the table and somebody else paid, so the organiser has "That's everything". */
function sentByPat(mock: MockBackend) {
  Object.assign(receipt(mock), { paid_by: ID.pat, claims_sent_at: new Date().toISOString(), claim_deadline: new Date(Date.now() + 86_400_000).toISOString() })
}

async function sayThatIsEverything(page: Page, mock: MockBackend) {
  sentByPat(mock)
  await moneyThenClaim(page, mock)
  await page.getByRole('button', { name: "That's everything" }).click()
  await expect.poll(() => mock.writesTo('rpc/respond_to_receipt').length).toBe(1)
}

test('"That\'s everything", then Edit items: the first save goes through', async ({ page, mock }) => {
  await sayThatIsEverything(page, mock)
  await editItems(page)
  await saveItemsFirstTime(page, mock)
})

test('share the leftovers, then Edit items: the first save goes through', async ({ page, mock }) => {
  await moneyThenClaim(page, mock)
  await page.getByRole('button', { name: 'Sort out the rest' }).first().click()
  await sheet(page).getByRole('radio', { name: /I'll pay for it myself/ }).click()
  await sheet(page).getByRole('button', { name: /I'll pay for it myself|pays for it/ }).last().click()
  await expect.poll(() => mock.writesTo('rpc/share_receipt_leftovers').filter((w) => !w.body.p_preview).length).toBe(1)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await editItems(page)
  await saveItemsFirstTime(page, mock)
})

test('"That\'s everything", then the plain form: the words are saved first time', async ({ page, mock }) => {
  await sayThatIsEverything(page, mock)
  await editItems(page)
  await sheet(page).getByRole('button', { name: 'Back', exact: true }).click()
  await sheet(page).getByRole('textbox', { name: 'What was it for?' }).fill('Izakaya night')
  await sheet(page).locator('button[type="submit"]').click()
  await expect(page.getByText('Expense updated')).toBeVisible()
  await expect(refused(page)).toHaveCount(0)
  expect(receipt(mock).description).toBe('Izakaya night')
})

test('"That\'s everything", then switch to an even split: the conversion goes through first time', async ({ page, mock }) => {
  await sayThatIsEverything(page, mock)
  await editItems(page)
  await sheet(page).getByRole('button', { name: 'Back', exact: true }).click()
  await sheet(page).getByRole('button', { name: /^Itemised between/ }).click()
  await sheet(page).getByRole('button', { name: 'Equal', exact: true }).or(sheet(page).getByRole('radio', { name: 'Equal' })).first().click()
  await sheet(page).locator('button[type="submit"]').click()
  await expect(page.getByText('Expense updated')).toBeVisible()
  await expect(refused(page)).toHaveCount(0)
  expect(mock.writesTo('rpc/convert_to_plain_expense')).toHaveLength(1)
  // The database sets these two itself and refuses them from the app.
  expect(Object.keys(mock.writesTo('rpc/convert_to_plain_expense')[0].body.p_expense)).not.toEqual(expect.arrayContaining(['status']))
})
