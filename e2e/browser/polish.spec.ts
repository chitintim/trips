/** Things the eye found in the pictures, held so that they do not come back: each is asserted on what is drawn. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { openScreen } from '../design/prepare'
import { SCREENS } from '../design/screens'
import { measure } from '../design/measure'

const screen = (nn: number) => SCREENS.find((s) => s.nn === nn)!

test.use({ locale: 'en-GB', timezoneId: 'Europe/London', serviceWorkers: 'block', contextOptions: { reducedMotion: 'reduce' } })

for (const width of [390, 320]) {
  test(`a long trip name at ${width}: two lines in Today’s header, named and titled in full, and a tap shows all of it`, async ({ page, mock }) => {
    await page.setViewportSize({ width, height: 844 })
    await openScreen(page, mock, screen(16))
    const full = 'Lisbon Long Weekend (the one with all the custard tarts)'
    const heading = page.locator('h1[data-trip-title]')
    await expect(heading).toHaveAccessibleName(full)
    await expect(heading).toHaveAttribute('title', full)
    const fit = await heading.evaluate((el) => ({ lines: Math.round(el.clientHeight / parseFloat(getComputedStyle(el).lineHeight)), cut: el.scrollHeight > el.clientHeight }))
    expect(fit).toEqual({ lines: 2, cut: width === 320 })
    await page.getByRole('button', { name: full, exact: true }).click()
    const title = page.getByRole('dialog').getByRole('heading', { level: 2 })
    await expect(title).toContainText(full)
    // All of it: it wraps, and nothing runs past the box.
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth && getComputedStyle(el).textOverflow !== 'ellipsis')).toBe(true)
  })
}

test('the calendar link: "Turn this link off" has a line of its own, under "Make a new link"', async ({ page, mock }) => {
  await openScreen(page, mock, screen(107))
  const make = (await page.getByRole('button', { name: 'Make a new link' }).boundingBox())!
  const off = (await page.getByRole('button', { name: 'Turn this link off' }).boundingBox())!
  expect(off.y - (make.y + make.height)).toBeGreaterThanOrEqual(24)
})

for (const nn of [96, 125]) {
  test(`screen ${nn}, offline: what saves is unavailable, and comes back with the connection`, async ({ page, mock, context }) => {
    await openScreen(page, mock, screen(nn))
    const writes = page.locator('main [data-write]')
    expect(await writes.count()).toBeGreaterThan(0)
    for (const control of await writes.all()) await expect(control).toHaveAttribute('aria-disabled', 'true')
    if (nn === 125) {
      // Settle up opens a page that can be read with no signal (142 2.3)
      await expect(page.getByRole('button', { name: 'Record a payment' })).toHaveAttribute('aria-disabled', 'true')
      // A tap does nothing: no sheet opens.
      await page.getByRole('button', { name: 'Record a payment' }).click({ force: true })
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
    await context.setOffline(false)
    for (const control of await writes.all()) await expect(control).not.toHaveAttribute('aria-disabled', 'true')
  })
}

test('the bottom bar marks one section, the one shown, and Add never looks current', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openScreen(page, mock, screen(123))
  const bar = page.getByRole('navigation', { name: 'Trip sections' })
  await expect(bar.locator('[aria-current]')).toHaveCount(1)
  await expect(bar.locator('[aria-current]')).toContainText('Money')
  const paint = (name: string) => bar.getByRole('button', { name: new RegExp(`^${name}`) }).locator('[data-nav-icon]').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await paint('Money')).not.toBe('rgba(0, 0, 0, 0)')
  expect(await paint('Add')).toBe('rgba(0, 0, 0, 0)')
  expect(await paint('Plan')).toBe('rgba(0, 0, 0, 0)')
})

test('admin: signing out is in words on the first screen and asks once', async ({ page, mock }) => {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await openScreen(page, mock, screen(133))
    const out = page.getByRole('button', { name: 'Sign out', exact: true })
    await expect(out).toBeInViewport()
    await out.click()
    await expect(page.getByRole('dialog', { name: 'Sign out?' })).toBeVisible()
    await page.getByRole('button', { name: 'Not now' }).click()
  }
})

test('admin invitations on a phone: the account state shares the name’s line and the block starts on one edge', async ({ page, mock }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openScreen(page, mock, screen(133))
  const card = page.locator('ul[aria-label="Invitations"] > li').filter({ hasText: 'JAPOW-DONE-3' })
  const rows = await card.locator('dd p').evaluateAll((list) => list.map((p) => ({ left: Math.round(p.getBoundingClientRect().left), badge: p.nextElementSibling ? p.nextElementSibling.getBoundingClientRect().top < p.getBoundingClientRect().bottom : null })))
  expect(new Set(rows.map((r) => r.left)).size).toBe(1)
  expect(rows[0].badge).toBe(true)
})

/** The mean brightness, 0 to 255, of what is painted in the middle of the map. */
async function mapBrightness(page: Page) {
  const box = (await page.locator('.leaflet-container').first().boundingBox())!
  const png = await page.screenshot({ clip: { x: box.x + box.width * 0.2, y: box.y + box.height * 0.3, width: box.width * 0.6, height: box.height * 0.4 } })
  return page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, image.width, image.height)
    let sum = 0
    for (let i = 0; i < data.length; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    return sum / (data.length / 4)
  }, [...png])
}

test('the map is dark in the dark theme, as painted and not only as styled', async ({ page, mock }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await openScreen(page, mock, screen(24))
  expect(await mapBrightness(page)).toBeLessThan(90)
})

test('Today: a payment to confirm has its own button, the one filled button, and it opens the confirm step', async ({ page, mock }) => {
  await openScreen(page, mock, screen(18))
  const confirm = page.getByRole('button', { name: 'Confirm', exact: true })
  await expect(confirm).toBeVisible()
  expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  const background = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await background('Confirm')).not.toBe('rgba(0, 0, 0, 0)')
  expect(await background('Add expense')).toBe('rgba(0, 0, 0, 0)')
  await confirm.click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Confirm received' })).toBeVisible()
})

test('a new trip with nobody else on it: inviting is the one filled button, with what happens', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.trip_participants = mock.db.trip_participants.filter((p) => p.trip_id !== ID.tripPlan || p.user_id === mock.currentUserId)
  await page.goto(`/${ID.tripPlan}/people`)
  const invite = page.getByRole('button', { name: 'Invite someone', exact: true })
  await expect(invite).toBeVisible()
  expect(await invite.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  await expect(page.getByText(/they join the trip and say if they’re coming/)).toBeVisible()
})

for (const nn of [10, 11, 40, 49, 70, 71, 80]) {
  test(`screen ${nn}: no line starts or ends with a " · ", and a hyphenated word stays whole`, async ({ page, mock }) => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await openScreen(page, mock, screen(nn))
      expect((await page.evaluate(measure)).strandedSeparators, `at ${width}`).toEqual([])
      for (const word of await page.getByText('off-piste', { exact: true }).all()) expect(await word.evaluate((el) => el.getClientRects().length)).toBe(1)
    }
  })
}

test('the answer flow: Back and Next keep what was chosen', async ({ page, mock }) => {
  await openScreen(page, mock, screen(28))
  const sheet = page.getByRole('dialog')
  const option = sheet.locator('[role="radio"], [role="checkbox"], button[aria-pressed]').first()
  await option.click()
  const chosen = () => option.evaluate((el) => el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed'))
  await expect.poll(chosen).toBe('true')
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByText(/^Question 2 of/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(sheet.getByText(/^Question 1 of/)).toBeVisible()
  await expect.poll(chosen).toBe('true')
})

test('the expense editor, offline: a new expense is kept on this phone and nothing is sent; "Add" comes back with the connection', async ({ page, mock, context }) => {
  await openScreen(page, mock, screen(58))
  const sheet = page.getByRole('dialog').last()
  await sheet.getByRole('textbox', { name: 'What was it for?' }).fill('Lift passes')
  const add = sheet.getByRole('button', { name: /^Add ¥/ })
  const keep = sheet.getByRole('button', { name: 'Keep on this phone' })
  await expect(add).toBeVisible()
  // What has been sent, leaving out the dashboard read (an RPC, so the mock counts it): coming back online above re-reads it, and it can arrive after this line.
  const sent = () => mock.writes.filter((w) => w.target !== 'rpc/my_dashboard').length
  const before = sent()
  await context.setOffline(true)
  await expect(keep).toBeVisible()
  await expect(add).toHaveCount(0)
  await context.setOffline(false)
  await expect(add).toBeVisible()
  await context.setOffline(true)
  await keep.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('1 expense on this phone, not added yet')).toBeVisible()
  expect(sent()).toBe(before)
})
