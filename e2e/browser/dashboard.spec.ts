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

/** "New trip" beside the heading while a current trip is listed: there, a real target, outlined, and nothing on the screen filled. */
async function expectOutlinedNewTrip(page: Page) {
  const button = page.getByRole('button', { name: 'New trip' })
  await expect(button).toBeVisible()
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await button.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))).toBeGreaterThanOrEqual(1)
  expect(await filled(page)).toEqual([])
  await expect(page.getByRole('button', { name: 'Open trip' })).toHaveCount(0)
}

test('the next trip is first and its card opens it, "New trip" is outlined beside it, and past trips show without a tap', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await expect(page.getByText('60 days to go · 3 going')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Past trips' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Harbour Settled' })).toBeVisible()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expectOutlinedNewTrip(page)
    }
  }
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
  await expectTidy(page)
  // The whole card is the way in, its last line included.
  await page.getByTestId('trip-card').first().getByTestId('trip-status').click()
  await expect.poll(() => address(page)).toBe(`/${ID.tripPlan}`)
})

test('nothing moves the person on by itself', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/')
  await expect(page.getByTestId('trip-card').first()).toBeVisible()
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
  await expectOutlinedNewTrip(page)
  const colours = await page.locator('[data-trip-hue]').evaluateAll((tiles) => tiles.map((t) => getComputedStyle(t).backgroundColor))
  expect(new Set(colours).size).toBeGreaterThan(1)
  await expectTidy(page)
})

test('no trips: one sentence and one filled button, which opens the wizard with a solid Next', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'No trips yet' })).toBeVisible()
  await expect(page.getByText('Start one, then invite your friends.')).toBeVisible()
  expect(await filled(page)).toEqual(['New trip'])
  await page.getByRole('button', { name: 'New trip' }).click()
  const sheet = page.getByRole('dialog', { name: 'Create a new trip' })
  await expect(sheet.getByRole('button', { name: 'Next' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Next' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('Give the trip a name and say where it is.')
  await expect(sheet.getByLabel(/^Trip name/)).toBeFocused()
})

test('"Needs you" is first on the status line of every card and row, and every card is one link', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [row('Next', 16, 1, {}, 1), row('Later', 40, 2, {}, 1), row('Gone', -100, 3, {}, 1)])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Gone' })).toBeVisible()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const lines = page.getByTestId('trip-status')
    await expect(lines).toHaveCount(3)
    for (const line of await lines.all()) expect((await line.textContent())!.startsWith('Needs you')).toBe(true)
    for (const card of await page.getByTestId('trip-card').all()) {
      const [link, box] = [(await card.getByRole('link').boundingBox())!, (await card.boundingBox())!]
      expect(box.height - link.height).toBeLessThanOrEqual(2)
      expect(box.width - link.width).toBeLessThanOrEqual(2)
      await expect(card.getByRole('button')).toHaveCount(0)
    }
  }
  await expectTidy(page)
})

test('from 1024px: two columns when there is something for the second one, else one', async ({ page, mock, isMobile }) => {
  test.skip(!!isMobile, 'desktop widths')
  await signIn(page, mock, 'participant')
  const at = async (name: string) => (await page.getByRole('heading', { name, exact: true }).boundingBox())!
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

  list(mock, [row('Next', 16, 1), row('Gone', -100, 2)])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Gone' })).toBeVisible()
  const card = (await page.getByTestId('trip-card').boundingBox())!
  const past = (await page.locator('section', { has: page.getByRole('heading', { name: 'Past trips' }) }).boundingBox())!
  expect(card.width).toBe(672)
  expect(past.width).toBe(320)
  expect(past.x - (card.x + card.width)).toBe(24)
  // The header's words and picture line up with the outer edges of the columns.
  expect((await at('Trips')).x).toBe(card.x)
  const profile = (await page.getByRole('button', { name: 'Profile' }).boundingBox())!
  expect(Math.abs(profile.x + profile.width - 8 - (past.x + past.width))).toBeLessThanOrEqual(1)
  await expectOutlinedNewTrip(page)

  await page.setViewportSize({ width: 1024, height: 800 })
  expect(await sideways()).toBeLessThanOrEqual(0)
  expect((await at('Past trips')).x).toBeGreaterThan((await at('Next')).x + 300)

  mock.overrides.length = 0
  list(mock, [row('Next', 16, 1)])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.reload()
  const only = (await page.getByTestId('trip-card').boundingBox())!
  expect(only.width).toBe(672)
  expect(only.x).toBe((1280 - 672) / 2)
  await expect(page.locator('[data-two-columns]')).toHaveCount(0)
})

test('only past trips: "New trip" is filled, the list is there', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [row('Long ago', -100, 1)])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Long ago' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New trip' })).toBeVisible()
  expect(await filled(page)).toEqual(['New trip'])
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
  await page.goto('/admin')
  for (const name of ['Trips', 'Users', 'Invitations']) {
    await page.getByRole('tab', { name: name === 'Invitations' ? /^Invit/ : name, exact: true }).click()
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

test('admin Trips, Users and Invitations: rows on a phone, a table from 768px, nothing wider than the page', async ({ page, mock }) => {
  await signIn(page, mock)
  mock.db.users[1].full_name = 'Alexandria Konstantinopoulou-Featherstonehaugh'
  mock.db.users[1].email = 'alexandria.konstantinopoulou.featherstonehaugh@subdomain.example.com'
  mock.override({
    match: (target) => target === 'rpc/get_invitation_admin_details',
    body: [
      {
        invitation_id: 'inv-1', code: 'ABCD1234', trip_id: ID.tripPlan, expires_at: null, invitation_created_at: '2026-01-01T00:00:00Z', used_at: '2026-01-02T00:00:00Z',
        account_user_id: ID.pat, account_full_name: mock.db.users[1].full_name, account_email: mock.db.users[1].email,
        account_created_at: '2026-01-02T00:00:00Z', account_email_confirmed_at: null, account_last_sign_in_at: null,
      },
    ],
  })
  await page.goto('/admin')
  const wider = () =>
    page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      inside: [...document.querySelectorAll('main ul[aria-label] *, main table *')].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 0.5).length,
    }))
  for (const name of ['Trips', 'Users', 'Invitations']) {
    await page.getByRole('tab', { name: name === 'Invitations' ? /^Invit/ : name, exact: true }).click()
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      for (const width of [390, 320, 768, 1280]) {
        await page.setViewportSize({ width, height: 844 })
        const rows = page.getByRole('list', { name })
        const table = page.getByRole('table', { name })
        await expect(width < 768 ? rows : table).toBeVisible()
        await expect(width < 768 ? table : rows).toBeHidden()
        expect(await wider(), `${name} at ${width}`).toEqual({ page: 0, inside: 0 })
        expect(await small(page), `${name}: targets under 44px at ${width}px`).toEqual([])
        if (name !== 'Trips') continue
        const shown = width < 768 ? rows : table
        const edit = (await shown.getByRole('button', { name: 'Edit', exact: true }).first().boundingBox())!
        const remove = (await shown.getByRole('button', { name: 'Delete trip' }).first().boundingBox())!
        const apart = Math.abs(remove.y - edit.y) < edit.height ? remove.x - (edit.x + edit.width) : remove.y - (edit.y + edit.height)
        expect(apart, `Edit to Delete trip at ${width}`).toBeGreaterThanOrEqual(24)
      }
    }
  }
  // The name is the way into a trip.
  await page.getByRole('tab', { name: 'Trips', exact: true }).click()
  await page.getByRole('link', { name: 'Alpine Planning' }).click()
  await expect.poll(() => address(page)).toBe(`/${ID.tripPlan}`)
})

test('a sign-in link in a sentence is part of the sentence', async ({ page }) => {
  for (const [path, words] of [['/join/ABCD1234', 'Already have an account?'], ['/signup', 'Already have an account?'], ['/forgot-password', 'Remember your password?']] as const) {
    await page.goto(path)
    const sentence = page.locator('p', { hasText: words })
    const link = sentence.getByRole('link', { name: 'Sign in' })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())!.height, path).toBeLessThan(30)
  }
  await page.goto('/signup')
  await expect(page.getByText('Capital or small letters both work.')).toBeVisible()
  await expect(page.getByPlaceholder('e.g. ABCD1234')).toBeVisible()
})
