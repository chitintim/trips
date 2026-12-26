/** Claims, questions and access: picks that survive, one button at the foot, a focus that is never lost, and words that say what a switch stops. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, CLAIM_CODE, ID } from '../support/test'
import type { MockBackend } from '../support/mock'

const T = `/${ID.tripPlan}`
const KEPT = "Your picks were kept. Save them when you're ready."

const more = (page: Page, item: string) => page.getByRole('button', { name: `One more ${item}` })
const lineOf = (page: Page, item: string) => page.getByRole('listitem').filter({ hasText: item })
const receipt = (mock: MockBackend) => mock.db.expenses.find((e) => e.id === ID.expReceipt)!
const line = (mock: MockBackend, name: string) => mock.db.expense_line_items.find((l) => l.name_english === name)!
let claimId = 0
function claim(mock: MockBackend, user_id: string, item: string, quantity: number, amount: number) {
  claimId += 1
  mock.db.expense_item_claims.push({ id: `00000000-0000-4000-9000-${String(claimId).padStart(12, '0')}`, line_item_id: line(mock, item).id, expense_id: ID.expReceipt, user_id, quantity_claimed: quantity, amount_owed: amount, created_by: user_id, source: 'self' })
}
function sendToTable(mock: MockBackend, at = Date.now() + 3 * 86_400_000) {
  Object.assign(receipt(mock), { claims_sent_at: new Date().toISOString(), claim_deadline: new Date(at).toISOString(), claims_closed_at: null })
}
/** Come back to the page as a phone would after a call: the browser's own "leave?" question answered. */
async function reload(page: Page) {
  page.once('dialog', (d) => void d.accept())
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Izakaya receipt' })).toBeVisible()
}
const refresh = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))

/** The filled buttons on screen. */
const mains = (page: Page) =>
  page.locator('button:visible').evaluateAll((all) => all.filter((b) => b.className.includes('bg-[var(--action)]')).map((b) => (b.textContent ?? '').trim()))

async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  // "Skip to the content" is out of sight until it has the keyboard's focus: it is not something to tap.
  const small = await page.locator('button:visible, a:visible:not([href="#content"])').evaluateAll((els) => els.map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent, h: el.getBoundingClientRect().height })).filter((x) => x.h < 43.5))
  expect(small).toEqual([])
}
async function fitsEverywhere(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 740 })
      await fits(page)
    }
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 740 })
}

test('picks not yet saved come back after a reload, and are forgotten once saved', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/set_my_receipt_claims', body: { ok: true } })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await more(page, 'Yakitori').click()
  await expect(page.getByText('You: 1/2')).toBeVisible()
  await reload(page)
  await expect(page.getByText(KEPT)).toBeVisible()
  await expect(page.getByText('You: 1/2')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Save my items' })).not.toHaveAttribute('data-incomplete', '')
  await fitsEverywhere(page)

  claim(mock, ID.pat, 'Yakitori', 1, 10)
  await page.getByRole('button', { name: 'Save my items' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await reload(page)
  await expect(page.getByText('You: 1/2')).toBeVisible()
  await expect(page.getByText(KEPT)).toHaveCount(0)
})

test('a kept pick for an item that has gone is dropped, and the page says so', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await more(page, 'Yakitori').click()
  await more(page, 'Ramen').click()
  mock.db.expense_line_items = mock.db.expense_line_items.filter((l) => l.name_english !== 'Ramen')
  await reload(page)
  await expect(page.getByText('Some items are no longer on this receipt, so those picks were dropped.')).toBeVisible()
  await expect(page.getByText(KEPT)).toBeVisible()
  await expect(page.getByText('You: 1/2')).toHaveCount(1)
})

test('one filled button, at the top and at the end, at 390 and 320', async ({ page, mock }) => {
  sendToTable(mock)
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(page.getByRole('button', { name: "That's everything" })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    for (const y of [0, 9999]) {
      await page.evaluate((top) => window.scrollTo(0, top), y)
      await expect.poll(() => mains(page)).toEqual(["That's everything"])
    }
  }
  await more(page, 'Yakitori').click()
  await expect.poll(() => mains(page)).toEqual(['Save my items'])
  await expect(page.getByRole('button', { name: "That's everything" })).toHaveCount(0)
  await fitsEverywhere(page)
})

test('somebody else claims the same item while my picks wait: the line says so and the other picks stay', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/set_my_receipt_claims', status: 400, body: { code: 'P0001', hint: 'overclaimed', message: 'no' } })
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await more(page, 'Yakitori').click()
  await more(page, 'Ramen').click()
  claim(mock, ID.olive, 'Yakitori', 2, 20)
  await page.getByRole('button', { name: 'Save my items' }).click()
  await expect(lineOf(page, 'Yakitori').getByText('Not saved: somebody picked this just before you. Take yours off to save the rest.')).toBeVisible()
  await expect(page.getByText('You: 1/2')).toHaveCount(2)
  await expect(lineOf(page, 'Ramen').getByText(/^Not saved/)).toHaveCount(0)
  await reload(page)
  await expect(page.getByText('You: 1/2')).toHaveCount(2)
})

test('the payer closes the receipt while my picks wait: each line says so and nothing is lost', async ({ page, mock }) => {
  sendToTable(mock)
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await more(page, 'Yakitori').click()
  receipt(mock).claims_closed_at = new Date().toISOString()
  await refresh(page)
  await expect(lineOf(page, 'Yakitori').getByText('Not saved: this receipt has been closed. Your pick is still on this phone.')).toBeVisible()
  await expect(page.getByText('You: 1/2')).toBeVisible()
})

test('an item somebody claimed part of on their own has no share button and says who to ask', async ({ page, mock }) => {
  mock.db.expense_line_items.forEach((l) => (l.quantity = 3))
  claim(mock, ID.olive, 'Yakitori', 2, 13.33)
  claim(mock, ID.gina, 'Yakitori', 1, 6.67)
  await signIn(page, mock, 'participant')
  await page.goto(`/claim/${CLAIM_CODE}`)
  await expect(lineOf(page, 'Yakitori').getByText('Olive and Gina picked this. If that\'s not right, Olive can change it.')).toBeVisible()
  await expect(lineOf(page, 'Yakitori').getByRole('button', { name: 'I had some of this too' })).toHaveCount(0)
})

test.describe('on a phone in London, for a trip in Japan', () => {
  test.use({ timezoneId: 'Europe/London' })

  test('the rule in one place, the time on both clocks, the title, the way back, offline and the original', async ({ page, mock, context }) => {
    mock.db.trips.find((t) => t.id === ID.tripPlan)!.time_zone = 'Asia/Tokyo'
    line(mock, 'Ramen').name_original = 'ラーメン'
    // the words below name the day, so the page is given one before it: written out alone, the date would pass and the receipt close
    mock.clock = '2027-01-04T10:00:00.000Z'
    await page.clock.setFixedTime(new Date(mock.clock))
    sendToTable(mock, Date.UTC(2027, 0, 11, 10, 0))
    await signIn(page, mock, 'participant')
    await page.goto(`/claim/${CLAIM_CODE}`)
    await expect(page.getByText(`Tap what you had, then "That's everything". On Mon 11 Jan, what's left is shared out.`)).toBeVisible()
    await expect(page.getByText('Tap the items you had.')).toHaveCount(0)
    await page.getByRole('button', { name: 'How sharing works' }).click()
    await expect(page.getByText(/^Reply by Mon 11 Jan( 2027)?, 10:00 your time \(19:00 in Tokyo\)$/)).toBeVisible()
    await expect(page.getByText(/up to an even share each/)).toBeVisible()
    await expect(page.locator('body')).not.toContainText('UTC')
    await expect(page).toHaveTitle('Izakaya receipt – Alpine Planning · Trips')

    await expect(page.getByText('ラーメン')).toHaveCount(0)
    await page.getByRole('button', { name: 'Show the original' }).click()
    await expect(page.getByText('ラーメン')).toBeVisible()
    await fitsEverywhere(page)

    await context.setOffline(true)
    await expect(page.getByRole('status').filter({ hasText: /no signal/i })).toBeVisible()
    await context.setOffline(false)
    await page.getByRole('button', { name: 'Back to Alpine Planning' }).click()
    await expect(page).toHaveURL(new RegExp(`/${ID.tripPlan}`))
  })
})

const DINNERS = 'Where is the big dinner?'
function addQuestion(mock: MockBackend) {
  const id = '00000000-0000-4000-8000-000000009201'
  mock.db.planning_sections.push({ ...mock.db.planning_sections[0], id, title: DINNERS, order_index: 2 })
  for (const [n, title] of ['Kappa-tei izakaya', 'Barbecue'].entries()) mock.db.options.push({ ...mock.db.options[0], id: `00000000-0000-4000-8000-00000000921${n}`, section_id: id, title, order_index: n })
}

test('Next, Back and Finish put the focus on the new heading', async ({ page, mock }) => {
  addQuestion(mock)
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('button', { name: /^Answer all/ }).click()
  const flow = page.getByRole('dialog')
  const heading = flow.getByRole('heading', { level: 3 })
  const focused = async () => {
    await expect(heading).toBeFocused()
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
  }
  const first = await heading.innerText()
  await flow.getByRole('button', { name: 'Skip for now' }).click()
  await expect(heading).not.toHaveText(first)
  await focused()
  await expect(heading).toHaveAccessibleDescription(/^Question 2 of 3/)
  await flow.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(heading).toHaveText(first)
  await focused()
  for (let i = 0; i < 3; i++) await flow.getByRole('button', { name: 'Skip for now' }).click()
  await expect(heading).toHaveText(/still need/)
  await focused()
  await flow.getByRole('button', { name: /^Answer (it|them) now/ }).click()
  await expect(heading).toHaveText(first)
  await focused()
})

test('each option has one name, and each "who chose" button its own', async ({ page, mock }) => {
  addQuestion(mock)
  const stamp = new Date().toISOString()
  let n = 0
  for (const [option, user] of [['0', ID.pat], ['0', ID.gina], ['1', ID.olive]]) {
    n += 1
    mock.db.option_votes.push({ id: `00000000-0000-4000-8000-00000000930${n}`, option_id: `00000000-0000-4000-8000-00000000921${option}`, user_id: user, rank: null, created_at: stamp, updated_at: stamp })
  }
  await signIn(page, mock)
  await page.goto(`${T}/plan`)
  await page.getByRole('button', { name: new RegExp(`^${DINNERS.replace('?', '\\?')}`) }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('radio', { name: /^Kappa-tei izakaya, .*£120 each, chosen by 2$/ })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Who chose Kappa-tei izakaya (2)' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Who chose Barbecue (1)' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'View all selections' })).toHaveCount(0)
})

test('the link from an email opens Emails and reminders; the switch says what it stops; what others see is a plain list', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  // The link opens Profile and, over it, Emails and reminders: no taps.
  await page.goto(`${T}?profile=emails`)
  const emails = page.getByRole('dialog', { name: 'Emails and reminders' })
  await expect(emails.getByRole('checkbox', { name: /^All emails from Trips/ })).toBeVisible()
  await expect(emails.getByText("Without these you won't hear when somebody sends you money, when there's a receipt to look at, or when you're offered a place. Sign-in emails always come.")).toBeVisible()
  await fitsEverywhere(page)
  await emails.getByRole('button', { name: 'Done' }).click()
  await expect(emails).toHaveCount(0)
  await page.getByRole('button', { name: 'What others can see' }).click()
  const seen = page.getByRole('dialog', { name: 'What others can see' })
  await expect(seen.getByText('Your part of expenses')).toBeVisible()
  // Until the column lockdown is applied (lib/contactsLocked) people on your trips can read your address, and the list says so.
  await expect(seen.getByText('Your name, picture and email address')).toBeVisible()
  await expect(seen.getByText(/Organisers of your trips/)).toHaveCount(0)
  await fitsEverywhere(page)
})
