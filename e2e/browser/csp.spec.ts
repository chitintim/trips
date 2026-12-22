/** Every screen of the built app, signed in against the mock: no CSP violation, no crash, no console error. */
import { test, expect, signIn, duringTrip, ID, CLAIM_CODE, type Problems, type Who } from '../support/test'
import type { Page } from '@playwright/test'
import type { MockBackend } from '../support/mock'
import { openDayGroups, openTripMenuItem } from '../support/app'

async function clean(page: Page, mock: MockBackend, problems: Problems, screen: string) {
  // Let late requests and lazy pieces finish before judging.
  await page.waitForLoadState('networkidle')
  expect.soft(problems.csp, `${screen}: CSP violations`).toEqual([])
  expect.soft(problems.pageErrors, `${screen}: page errors`).toEqual([])
  expect.soft(problems.consoleErrors, `${screen}: console errors`).toEqual([])
  expect.soft(mock.unhandled, `${screen}: requests the mock has no answer for`).toEqual([])
}

const signedOut: Array<[string, string, RegExp]> = [
  ['login', '/login', /welcome back/i],
  ['sign-up', '/signup', /invitation/i],
  ['forgot password', '/forgot-password', /password/i],
  ['join', '/join/LINKCODE1', /Alpine Planning/],
  ['receipt link', '/receipt#t=fake-receipt-token', /Izakaya receipt/],
  ['payment link', '/confirm-payment#t=fake-payment-token', /Olive/],
]

for (const [name, path, text] of signedOut) {
  test(`${name} (signed out)`, async ({ page, mock, problems }) => {
    await page.goto(path)
    await expect(page.getByText(text).first()).toBeVisible()
    if (path.includes('#t=')) await expect(page).not.toHaveURL(/#t=/)
    await clean(page, mock, problems, name)
  })
}

const signedIn: Array<[string, Who, string, RegExp]> = [
  ['dashboard', 'participant', '/', /Alpine Planning/],
  ['admin dashboard', 'organiser', '/', /Reminder emails/],
  ['today', 'organiser', `/${ID.tripPlan}`, /Alpine Planning/],
  ['plan', 'organiser', `/${ID.tripPlan}/plan`, /Where are we staying/],
  ['money', 'organiser', `/${ID.tripPlan}/money`, /Welcome dinner/],
  ['people', 'organiser', `/${ID.tripPlan}/people`, /Gina/],
  ['settled money', 'participant', `/${ID.tripDone}/money`, /Boat fuel/],
  ['claim page', 'participant', `/claim/${CLAIM_CODE}`, /Yakitori/],
  ['settle up', 'participant', `/${ID.tripPlan}/money?tab=settle-up`, /Record a payment/],
]

for (const [name, who, path, text] of signedIn) {
  test(`${name}`, async ({ page, mock, problems }) => {
    await signIn(page, mock, who)
    await page.goto(path)
    if (path.endsWith('/money')) await openDayGroups(page)
    await expect(page.getByText(text).first()).toBeVisible()
    await clean(page, mock, problems, name)
  })
}

test('today on the trip', async ({ page, mock, problems }) => {
  await duringTrip(page, mock)
  await signIn(page, mock, 'participant')
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText(/Day 2 of 8/).first()).toBeVisible()
  await clean(page, mock, problems, 'on the trip')
})

test('the trip menu and Profile', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await openTripMenuItem(page, 'Profile')
  await expect(page.getByRole('button', { name: 'Download my data' })).toBeVisible()
  await clean(page, mock, problems, 'profile')
})

test('the Add sheet', async ({ page, mock, problems }) => {
  test.fixme(process.env.REDESIGN !== '1', 'after the redesign merge')
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await page.getByRole('button', { name: 'Add', exact: true }).filter({ visible: true }).first().click()
  await expect(page.getByRole('dialog', { name: 'Add' })).toBeVisible()
  await clean(page, mock, problems, 'add sheet')
})

test('plan: days and map, with tiles and marker images', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/plan`)
  await page.getByRole('tab', { name: /^Days/ }).or(page.getByRole('radio', { name: /^Days/ })).click()
  await expect(page.getByText('Fly out').first()).toBeVisible()
  await page.getByRole('tab', { name: /^Map/ }).or(page.getByRole('radio', { name: /^Map/ })).click()
  await expect(page.locator('.leaflet-container')).toBeVisible()
  await expect(page.locator('img.leaflet-tile').first()).toHaveJSProperty('complete', true)
  // The tile really decoded (a blocked image has width 0).
  await expect.poll(() => page.locator('img.leaflet-tile').first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await expect(page.locator('.leaflet-marker-pane > *').first()).toBeAttached()
  const broken = await page.locator('.leaflet-marker-pane img').evaluateAll((imgs) => (imgs as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src))
  expect(broken, 'marker images that did not load').toEqual([])
  await clean(page, mock, problems, 'map')
})

test('money: expense detail and the receipt PDF', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await openDayGroups(page)
  // An Edit button on each card before the redesign; after it the row opens the expense.
  const edit = page.getByRole('button', { name: 'Edit', exact: true }).first()
  const row = page.getByRole('button', { name: /Welcome dinner/ }).first()
  await expect(edit.or(row).first()).toBeVisible()
  await ((await edit.isVisible()) ? edit : row).click()
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Welcome dinner')
  await clean(page, mock, problems, 'expense detail')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // On the card before the redesign; inside the expense after it.
  const view = page.getByRole('button', { name: 'View receipt' })
  if (!(await view.first().isVisible())) await page.getByRole('button', { name: /Izakaya receipt/ }).first().click()
  await view.first().click()
  const frame = page.locator('iframe').first()
  await expect(frame).toBeAttached()
  await expect(frame).toHaveAttribute('src', /trips-mock\.supabase\.invalid|^blob:/)
  await expect.poll(() => mock.log.filter((l) => l.startsWith('GET storage/v1/object/sign/receipts/') && l.includes('.pdf')).length).toBeGreaterThan(0)
  // "Download" fetches the file and saves it through a blob: address.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).click()
  expect((await download).url()).toMatch(/^blob:/)
  await clean(page, mock, problems, 'receipt viewer')
})

test('ask sheet, with a streamed answer', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await page.getByRole('button', { name: /^Ask( the assistant)?$/ }).click()
  const dialog = page.getByRole('dialog').last()
  await dialog.locator('textarea, input[type="text"]').first().fill('When do we fly?')
  await dialog.getByRole('button', { name: /send/i }).click()
  await expect(dialog.getByText('You fly out on the first day.')).toBeVisible()
  await clean(page, mock, problems, 'ask')
})

test('no script is refused by the policy when the app starts', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('Alpine Planning').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(problems.csp).toEqual([])
})

for (const tab of ['Health', 'Assistant']) {
  test(`admin ${tab} tab`, async ({ page, mock, problems }) => {
    await signIn(page, mock)
    await page.goto('/')
    await page.getByRole('tab', { name: new RegExp(tab) }).click()
    await expect(page.getByText(tab === 'Health' ? 'Reminder emails' : /Harbour Settled|Alpine Planning/).first()).toBeVisible()
    await clean(page, mock, problems, `admin ${tab}`)
  })
}
