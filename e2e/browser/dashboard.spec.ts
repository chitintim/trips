/** "Your trips" and the pages seen before signing in: what is on them, one filled button, nothing cut, nothing that moves the person on. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import { address } from '../support/app'
import type { MockBackend } from '../support/mock'

const LONG = 'Lisbon Long Weekend (the one with all the custard tarts)' // 57 characters

const row = (name: string, start: number, n: number, extra: Record<string, unknown> = {}, attention = 0) => ({
  trip: {
    id: `00000000-0000-4000-8000-${String(7000 + n).padStart(12, '0')}`,
    name,
    location: 'Lisbon',
    start_date: day(start),
    end_date: day(start + 4),
    status: start + 4 < 0 ? 'trip_completed' : 'booking_details',
    created_by: ID.olive,
    is_public: false,
    confirmation_enabled: true,
    capacity_limit: null,
    ...extra,
  },
  is_member: true,
  my_role: 'participant',
  going: 8,
  invited: 0,
  participant_count: 8,
  capacity: null,
  attention,
})

const list = (mock: MockBackend, rows: unknown[]) => mock.override({ match: (target) => target === 'rpc/my_dashboard', body: rows })

/** Buttons and links painted in the action colour. */
const filled = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.background = 'var(--action)'
    document.body.append(probe)
    const action = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [...document.querySelectorAll('button, a')].filter((e) => getComputedStyle(e).backgroundColor === action).map((e) => e.textContent?.trim())
  })

/** Words cut off, and sideways overflow of the page. */
const cuts = (page: Page) =>
  page.evaluate(() => ({
    cut: [...document.querySelectorAll<HTMLElement>('h1, h2, h3, p, span, [role="heading"]')]
      .filter((e) => !e.closest('.sr-only') && e.getClientRects().length > 0)
      .filter((e) => {
        const s = getComputedStyle(e)
        return s.textOverflow === 'ellipsis' || (s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 1) || e.getBoundingClientRect().right > window.innerWidth + 1
      })
      .map((e) => e.textContent),
    sideways: document.documentElement.scrollWidth - window.innerWidth,
  }))

/** Buttons and links under 44px either way, leaving out links inside a sentence and the shared segmented control (its own package sizes it). */
const small = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('button, a[href], select, input:not([type="checkbox"])')]
      .filter((e) => e.getClientRects().length > 0 && !e.closest('p') && !e.closest('.sr-only') && e.getAttribute('role') !== 'tab')
      .map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, box: e.getBoundingClientRect() }))
      .filter(({ box }) => box.height < 43.5 || box.width < 43.5)
      .map(({ name, box }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`)
  )

async function expectTidy(page: Page) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await cuts(page), `cut text or sideways scroll at ${width}px`).toEqual({ cut: [], sideways: 0 })
    expect(await small(page), `targets under 44px at ${width}px`).toEqual([])
  }
}

test('the next trip is first, with the only filled button, and past trips show without a tap', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await expect(page.getByText('60 days to go · 3 going')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Past trips' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Harbour Settled' })).toBeVisible()
  expect(await filled(page)).toEqual(['Open trip'])
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
  await expectTidy(page)
  await page.getByRole('button', { name: 'Open trip' }).click()
  await expect.poll(() => address(page)).toBe(`/${ID.tripPlan}`)
})

test('nothing moves the person on by itself', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Open trip' })).toBeVisible()
  await page.waitForTimeout(8000)
  expect(address(page)).toBe('/')
  await expect(page.getByText(/taking you to/i)).toHaveCount(0)
})

test('eleven trips with a long name: under way first, "Needs you" moves nothing, every name whole, two colours', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [
    row('Far away', 90, 1, {}, 2),
    row(LONG, 30, 2, {}, 1),
    row('Under way now', -1, 3),
    ...Array.from({ length: 8 }, (_, i) => row(`${LONG} ${i + 1}`, -30 * (i + 1), 10 + i, {}, i === 0 ? 1 : 0)),
  ])
  await page.goto('/')
  await expect(page.getByText('Day 2 of 5 · 8 going')).toBeVisible()
  const names = await page.getByRole('heading', { level: 3 }).allTextContents()
  expect(names.slice(0, 3)).toEqual(['Under way now', LONG, 'Far away'])
  expect(names).toHaveLength(11)
  expect(await filled(page)).toEqual(['Open trip'])
  const colours = await page.locator('[data-trip-hue]').evaluateAll((tiles) => tiles.map((t) => getComputedStyle(t).backgroundColor))
  expect(new Set(colours).size).toBeGreaterThan(1)
  await expectTidy(page)
})

test('no trips: one sentence and one filled button, which opens the wizard with a solid Next', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'No trips yet' })).toBeVisible()
  expect(await filled(page)).toEqual(['New trip'])
  await page.getByRole('button', { name: 'New trip' }).click()
  const sheet = page.getByRole('dialog', { name: 'Create a new trip' })
  await expect(sheet.getByRole('button', { name: 'Next' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Give the trip a name and say where it is.')
  await expect(sheet.getByLabel(/^Trip name/)).toBeFocused()
})

test('only past trips: nothing filled, the list is there', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [row('Long ago', -100, 1)])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Long ago' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New trip' })).toBeVisible()
  expect(await filled(page)).toEqual([])
})

test('the list that fails to load says so and loads again from the same place', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  mock.override({ match: (target) => target === 'rpc/my_dashboard', status: 403, body: { message: 'permission denied', code: '42501' } })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText("Couldn't load your trips.", { timeout: 20_000 })
  await expect(page.getByText('No trips yet')).toHaveCount(0)
  mock.overrides.length = 0
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
})

test('archived and hidden trips sit in closed rows, and a hidden one can be shown again', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [row('Put away', 30, 1, { archived_at: new Date().toISOString() }), { ...row(LONG, 40, 2), hidden: true }])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'No current trips' })).toBeVisible()
  await page.getByRole('button', { name: 'Archived (1)' }).click()
  await expect(page.getByRole('heading', { name: 'Put away' })).toBeVisible()
  await page.getByRole('button', { name: 'Hidden from your list (1)' }).click()
  await expect(page.getByRole('button', { name: 'Show again' })).toBeVisible()
  await expectTidy(page)
})

test('Profile opens from the header', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('sign out from Profile on the dashboard', async ({ page, mock }) => {
  test.fixme(process.env.REDESIGN !== '1', 'needs D11')
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await page.getByRole('button', { name: 'Profile' }).click()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  expect(mock.signedOut).toBe(1)
})

for (const [name, path, heading] of [
  ['sign in', '/login', 'Welcome back'],
  ['sign up', '/signup', 'You’re invited'],
  ['forgot password', '/forgot-password', 'Forgot password?'],
  ['an invitation', '/join/ABCD1234', 'Alpine Planning'],
  ['an unsubscribe link with no token', '/unsubscribe', 'This link is not valid.'],
  ['a payment link with no token', '/confirm-payment', 'This link is missing its code — open the email again or open the app.'],
] as const) {
  test(`${name}: at most one filled button, nothing cut, 44px targets`, async ({ page }) => {
    await page.goto(path)
    await expect(page.getByText(heading, { exact: true })).toBeVisible()
    expect((await filled(page)).length).toBeLessThanOrEqual(1)
    await expectTidy(page)
  })
}

test('the admin frame: 44px targets, no emoji in the tabs, no sideways scroll of the page', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto('/')
  for (const name of ['Trips', 'Users', 'Invitations']) {
    await page.getByRole('tab', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
    expect((await filled(page)).length).toBeLessThanOrEqual(1)
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await small(page), `${name}: targets under 44px at ${width}px`).toEqual([])
      expect((await cuts(page)).sideways, `${name}: sideways scroll at ${width}px`).toBe(0)
    }
  }
})

test('the create-trip wizard at 320px: one filled button on every step, 44px targets', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/')
  await page.getByRole('button', { name: 'New trip' }).click()
  const sheet = page.getByRole('dialog', { name: 'Create a new trip' })
  const tidy = async () => {
    expect(await sheet.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0)
    const boxes = await sheet.locator('button:not([role="tab"]), input:not([type="checkbox"]), select').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(Math.min(...boxes)).toBeGreaterThanOrEqual(43.5)
  }
  await sheet.getByLabel(/^Trip name/).fill('Chamonix')
  await sheet.getByLabel(/^Location/).fill('France')
  await tidy()
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('tab', { name: 'Let the group choose' }).click()
  await sheet.getByRole('button', { name: 'Add another option' }).click()
  await tidy()
  await sheet.getByRole('tab', { name: 'We know the dates' }).click()
  await sheet.getByLabel(/^Start date/).fill(day(30))
  await sheet.getByLabel(/^End date/).fill(day(34))
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByRole('button', { name: 'Create trip' })).toBeVisible()
  await tidy()
})
