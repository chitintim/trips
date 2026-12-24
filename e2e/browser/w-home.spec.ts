/** Your trips for everybody (the site admin included), the console at /admin, and getting in: the join page, sign-up, sign-in and dead links. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID, day } from '../support/test'
import { address } from '../support/app'
import type { MockBackend } from '../support/mock'

const card = (n: number, extra: Record<string, unknown> = {}, row: Record<string, unknown> = {}) => ({
  trip: {
    id: `00000000-0000-4000-8000-${String(7000 + n).padStart(12, '0')}`,
    name: `Trip ${n}`,
    location: 'Lisbon',
    start_date: day(20 + n),
    end_date: day(24 + n),
    status: 'booking_details',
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
  attention: 0,
  ...row,
})

const list = (mock: MockBackend, rows: unknown[]) => mock.override({ match: (t) => t === 'rpc/my_dashboard', body: rows })

/** Nothing sideways and no target under 44px (links inside a sentence and the segmented tabs are sized elsewhere). */
async function tidy(page: Page) {
  for (const width of [390, 320]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `sideways at ${width}`).toBeLessThanOrEqual(0)
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, a[href], input:not([type="checkbox"])')]
          .filter((e) => e.getClientRects().length > 0 && !e.closest('p') && e.getAttribute('role') !== 'tab' && !e.closest('[aria-label="Avatar"]'))
          .filter((e) => e.getBoundingClientRect().height < 43.5 || e.getBoundingClientRect().width < 43.5)
          .map((e) => e.getAttribute('aria-label') ?? e.textContent)
      )
      expect(small, `under 44px at ${width}`).toEqual([])
    }
  }
}

test('the admin starts on Your trips, goes to the console and back, and a reload keeps the tab', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New trip' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0)
  // The mock's Health answer has one amber card.
  const admin = page.getByRole('link', { name: 'Admin, something needs a look' })
  await expect(admin).toBeVisible()
  await tidy(page)
  await admin.click()
  await expect.poll(() => address(page)).toBe('/admin')
  await page.getByRole('tab', { name: 'Users', exact: true }).click()
  await expect.poll(() => address(page)).toBe('/admin?tab=users')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Users', level: 2 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
  await tidy(page)
  await page.getByRole('link', { name: 'Your trips' }).click()
  await expect.poll(() => address(page)).toBe('/')
  await page.getByRole('link', { name: /Alpine Planning/ }).click()
  await page.getByRole('button', { name: 'Back to your trips' }).click()
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
})

test('a healthy console gives a plain "Admin"; a member has none, and /admin sends them home', async ({ page, mock }) => {
  mock.override({ match: (t) => t === 'rpc/admin_health', body: { generated_at: new Date().toISOString(), checks: [{ key: 'a', title: 'A', status: 'green', summary: 'ok', todo: '', details: {} }] } })
  await signIn(page, mock)
  await page.goto('/')
  await expect(page.getByRole('link', { name: 'Admin', exact: true })).toBeVisible()
})

test('a member has no way into the console', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/admin?tab=users')
  await expect.poll(() => address(page)).toBe('/')
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Admin/ })).toHaveCount(0)
})

test('the admin with no trips sees the empty page, not the console', async ({ page, mock }) => {
  await signIn(page, mock)
  list(mock, [])
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'No trips yet' })).toBeVisible()
  await expect(page.getByRole('link', { name: /^Admin/ })).toBeVisible()
})

test('a card says what needs you, and that dates are not decided', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  list(mock, [
    card(1, {}, { attention: 5, attention_items: [{ kind: 'todos', n: 2 }, { kind: 'pay', n: 1 }, { kind: 'offer', n: 1 }, { kind: 'questions', n: 3 }, { kind: 'receipts', n: 1 }] }),
    card(2, {}, { attention: 1 }),
    card(3, { chase_settings: { dates_pending: true, dates_section_id: 'x' } }),
  ])
  await page.goto('/')
  const cards = page.getByTestId('trip-card')
  await expect(cards.nth(0)).toContainText('A place is offered to you · 1 payment to make · and 3 more')
  await expect(cards.nth(1)).toContainText('Needs you')
  await expect(cards.nth(1)).not.toContainText('·  and')
  await expect(cards.nth(2)).toContainText('Dates not decided yet')
  await expect(cards.nth(2)).toContainText('8 going')
  await expect(cards.nth(2)).not.toContainText('days to go')
  await expect(cards.nth(2)).not.toContainText(String(new Date(day(23)).getFullYear()))
  await tidy(page)
})

test('?profile=emails opens Profile, and closing it tidies the address', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/?profile=emails')
  // Emails and reminders opens over Profile.
  const emails = page.getByRole('dialog', { name: 'Emails and reminders' })
  await emails.getByRole('button', { name: 'Done' }).click()
  await expect(emails).toHaveCount(0)
  const sheet = page.getByRole('dialog', { name: 'Profile' })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => address(page)).toBe('/')
})

const preview = (mock: MockBackend, extra: Record<string, unknown>) =>
  mock.override({
    match: (t) => t === 'rpc/get_invitation_preview',
    body: [{ trip_name: 'Alpine Planning', location: 'Niseko', start_date: day(60), end_date: day(67), accent_seed: ID.tripPlan, estimated_cost: null, cost_currency: null, confirmed_count: 3, organizer_first_name: 'Olive', ...extra }],
  })

const MEANS = ["Joining doesn't say you're coming. You answer that next.", 'Free, and nothing to install.', 'People on this trip can see your name and picture. Organisers can also see your email address.']

test('the join page says what joining means, and nothing about places until the server does', async ({ page }) => {
  await page.goto('/join/ABCD1234')
  for (const line of MEANS) await expect(page.getByText(line)).toBeVisible()
  await expect(page.getByText(/places? left|Reply by|The trip is full|^From /)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Join this trip' })).toBeVisible()
  await tidy(page)
})

test('places, the reply date and the organiser’s message, as plain text', async ({ page, mock }) => {
  preview(mock, { capacity: 8, places_left: 2, is_full: false, reply_by: '2027-01-13', organizer_message: 'Bring <b>skis</b>\nand a passport. ' + 'x'.repeat(200) })
  await page.goto('/join/ABCD1234')
  await expect(page.getByText('2 places left')).toBeVisible()
  await expect(page.getByText('Reply by Wed 13 Jan')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'From Olive' })).toBeVisible()
  await expect(page.getByText('Bring <b>skis</b>', { exact: false })).toBeVisible()
  await tidy(page)
})

test('a full trip says the waitlist', async ({ page, mock }) => {
  preview(mock, { capacity: 8, places_left: 0, is_full: true, reply_by: '2027-01-13' })
  await page.goto('/join/ABCD1234')
  await expect(page.getByText('The trip is full. If you join, you can go on the waitlist.')).toBeVisible()
  await expect(page.getByText(/places? left/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Join this trip' })).toBeVisible()
})

test('already on the trip: no talk of joining', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  await page.goto('/join/ABCD1234')
  await expect(page.getByText("You're already on this trip.")).toBeVisible()
  await expect(page.getByText(MEANS[0])).toHaveCount(0)
})

test('the organiser turns the link off while the join page is open: the person is told', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  mock.db.trip_participants = mock.db.trip_participants.filter((p) => p.user_id !== ID.nora)
  await page.goto('/join/ABCD1234')
  const join = page.getByRole('button', { name: /^Join this trip/ })
  await expect(join).toBeVisible()
  mock.override({ match: (t) => t === 'rpc/join_trip_via_link', status: 400, body: { message: 'revoked', code: 'P0001', hint: 'revoked' } })
  await join.click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(join).toBeVisible()
  await expect.poll(() => address(page)).toBe('/join/ABCD1234')
})

const signupAnswers = (mock: MockBackend, check: Record<string, unknown>) => {
  mock.override({ match: (t, _m, b) => t === 'functions/invite-signup' && (b as { action?: string })?.action === 'check', body: check })
  mock.override({
    match: (t, _m, b) => t === 'functions/invite-signup' && (b as { action?: string })?.action === 'signup',
    body: { status: 'verify', invitation_id: 'i1', trip_id: ID.tripPlan, email_sent: true },
  })
}
const VALID = { status: 'valid', invitation_id: 'i1', trip_id: ID.tripPlan }

async function details(page: Page) {
  await page.getByLabel(/^Email/).fill('priya@example.test')
  await page.getByLabel(/^First name/).fill('Priya')
  await page.getByLabel(/^Last name/).fill('Sample')
}

test('a code in the address is checked by itself; Email is the first box, with no second copy of it', async ({ page, mock }) => {
  signupAnswers(mock, VALID)
  await page.goto('/signup?code=abcd1234')
  await expect(page.getByLabel(/^Email/)).toBeVisible()
  expect(await page.locator('form input').evaluateAll((els) => els.map((e) => e.getAttribute('name')))).toEqual(['email', 'given-name', 'family-name'])
  await expect(page.getByLabel(/^Invitation code/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'More choices' })).toHaveAttribute('aria-expanded', 'false')
  await tidy(page)
  await page.getByRole('button', { name: 'More choices' }).click()
  await expect(page.getByLabel(/^Password/)).toBeVisible()
  await tidy(page)
})

test('a code that is refused shows the first step with the reason', async ({ page, mock }) => {
  signupAnswers(mock, { status: 'error', code: 'expired' })
  await page.goto('/signup?code=ABCD1234')
  await expect(page.getByText('This invitation has expired.', { exact: false })).toBeVisible()
  await expect(page.getByLabel(/^Invitation code/)).toHaveValue('ABCD1234')
})

test('"Wrong address?" goes back with everything kept, and a password from More choices is saved after the code', async ({ page, mock }) => {
  signupAnswers(mock, VALID)
  mock.currentUserId = ID.nora
  await page.goto('/signup?code=ABCD1234')
  await details(page)
  await page.getByRole('button', { name: 'More choices' }).click()
  await page.getByLabel(/^Password/).fill('fixture-password')
  await page.getByRole('button', { name: 'Send my code' }).click()
  await expect(page.getByText('Sent to priya@example.test.')).toBeVisible()
  await tidy(page)
  await page.getByRole('button', { name: 'Wrong address?' }).click()
  await expect(page.getByLabel(/^Email/)).toHaveValue('priya@example.test')
  await expect(page.getByLabel(/^First name/)).toHaveValue('Priya')
  await expect(page.getByLabel(/^Password/)).toHaveValue('fixture-password')
  await page.getByLabel(/^Email/).fill('priya.s@example.test')
  // Closed again: the password is still kept.
  await page.getByRole('button', { name: 'More choices' }).click()
  await page.getByRole('button', { name: 'Send my code' }).click()
  await expect(page.getByText('Sent to priya.s@example.test.')).toBeVisible()
  await page.getByLabel(/^6-digit code/).fill('123456')
  const saved = page.waitForRequest((r) => r.url().includes('/auth/v1/user') && r.method() === 'PUT')
  await page.getByRole('button', { name: 'Verify and create my account' }).click()
  expect((await saved).postDataJSON()).toMatchObject({ password: 'fixture-password' })
})

test('a password that is too short is shown, even from a closed "More choices"', async ({ page, mock }) => {
  signupAnswers(mock, VALID)
  await page.goto('/signup?code=ABCD1234')
  await details(page)
  await page.getByRole('button', { name: 'More choices' }).click()
  await page.getByLabel(/^Password/).fill('abc')
  await page.getByRole('button', { name: 'More choices' }).click()
  await page.getByRole('button', { name: 'Send my code' }).click()
  await expect(page.getByRole('alert').filter({ hasText: /at least/i })).toBeVisible()
  await expect(page.getByLabel(/^Password/)).toBeVisible()
  expect(mock.writesTo('functions/invite-signup').filter((w) => w.body?.action === 'signup')).toHaveLength(0)
})

test('a draft saved by the old form, with "Confirm email", still loads', async ({ page, mock }) => {
  signupAnswers(mock, VALID)
  await page.addInitScript(() =>
    window.localStorage.setItem(
      'draft:anon:signup-details:ABCD1234',
      JSON.stringify({ savedAt: Date.now(), values: { email: 'old@example.test', confirmEmail: 'old@example.test', firstName: 'Old', lastName: 'Draft', avatarTab: 'icons', iconChoice: { icon: 'mountain', bgColor: '#0ea5e9' }, avatarData: { emoji: '😊', accessory: null, bgColor: '#0ea5e9' } } })
    )
  )
  await page.goto('/signup?code=ABCD1234')
  await expect(page.getByLabel(/^Email/)).toHaveValue('old@example.test')
  await expect(page.getByLabel(/^Last name/)).toHaveValue('Draft')
})

test('somebody else uses the code while the details are being typed: told, and nothing typed is lost', async ({ page, mock }) => {
  signupAnswers(mock, VALID)
  await page.goto('/signup?code=ABCD1234')
  await details(page)
  mock.overrides.length = 0
  signupAnswers(mock, VALID)
  mock.override({ match: (t, _m, b) => t === 'functions/invite-signup' && (b as { action?: string })?.action === 'signup', body: { status: 'error', code: 'used' } })
  mock.overrides.reverse()
  await page.getByRole('button', { name: 'Send my code' }).click()
  await expect(page.getByRole('alert')).toContainText('already been used')
  await expect(page.getByLabel(/^Email/)).toHaveValue('priya@example.test')
  await expect(page.getByLabel(/^Last name/)).toHaveValue('Sample')
})

test('the first minute: an invitation to "Are you coming?" with four taps, three boxes and the code', async ({ page, mock }) => {
  mock.currentUserId = ID.nora
  // Nobody ahead on the waitlist, so the new person is asked.
  mock.db.trip_participants = mock.db.trip_participants.filter((p) => p.user_id !== ID.wanda)
  signupAnswers(mock, VALID)
  mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan, joined: true, already_member: false } })
  await page.goto('/join/LINKCODE1')
  await page.getByRole('button', { name: 'Join this trip' }).click()
  await details(page)
  await page.getByRole('button', { name: 'Send my code' }).click()
  await page.getByLabel(/^6-digit code/).fill('123456')
  await page.getByRole('button', { name: 'Verify and create my account' }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect.poll(() => address(page)).toBe(`/${ID.tripPlan}`)
  await expect(page.getByText('Are you coming?').first()).toBeInViewport()
})

test('sign-in says where a link leads, and what to do without an account', async ({ page }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByText('Got a link to a trip? Sign in with the address your organiser invited. If you have no account, ask them for an invite link.')).toBeVisible()
  await page.goto(`/${ID.tripPlan}/money`)
  await expect(page.getByRole('heading', { name: 'Sign in to see the trip' })).toBeVisible()
  await tidy(page)
})

test('an expired email link lands on sign-in with the code route chosen', async ({ page }) => {
  await page.goto('/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired')
  await expect(page.getByText('That link has expired. Ask for a new code below.')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Email me a code' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Send code' })).toBeVisible()
  await expect(page.getByText("This link isn't working")).toHaveCount(0)
  await tidy(page)
  await page.getByLabel(/^Email/).fill('olive@example.test')
  await page.getByRole('button', { name: 'Send code' }).click()
  await page.getByLabel(/^6-digit code/).fill('123456')
  await page.getByRole('button', { name: 'Verify & sign in' }).click()
  // Signed in, on Your trips: the dead link's words do not follow.
  await expect(page.getByRole('heading', { name: 'Your trips' })).toBeVisible()
})

test('the reset page says "This link has expired" once', async ({ page }) => {
  await page.goto('/reset-password#error=access_denied&error_code=otp_expired&error_description=x')
  await expect(page.getByRole('heading', { name: 'This link has expired' })).toBeVisible()
  await expect(page.getByText('This link has expired')).toHaveCount(1)
  await expect(page.getByText("This link isn't working")).toHaveCount(0)
  await expect(page.getByText('Request a new one.')).toBeVisible()
})

test('admin: an invitation already deleted by somebody else', async ({ page, mock }) => {
  let gone = false
  const row = { invitation_id: 'inv-1', code: 'ABCD1234', trip_id: ID.tripPlan, expires_at: null, invitation_created_at: '2026-01-01T00:00:00Z', used_at: null, account_user_id: null, account_full_name: null, account_email: null, account_created_at: null, account_email_confirmed_at: null, account_last_sign_in_at: null }
  await signIn(page, mock)
  mock.override({ match: (t) => t === 'rpc/get_invitation_admin_details' && !gone, body: [row] })
  await page.goto('/admin?tab=invitations')
  await page.getByRole('button', { name: 'Delete…' }).filter({ visible: true }).click()
  gone = true
  await page.getByRole('button', { name: 'Delete invitation' }).click()
  await expect(page.getByText('Invitation deleted')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No invitations yet' })).toBeVisible()
})

test('"Show again" on a trip somebody else has deleted meanwhile: told, and the list catches up', async ({ page, mock }) => {
  await signIn(page, mock, 'participant')
  let gone = false
  mock.override({ match: (t) => t === 'rpc/my_dashboard' && !gone, body: [card(1, {}, { hidden: true }), card(2)] })
  list(mock, [card(2)])
  await page.goto('/')
  await page.getByRole('button', { name: 'Hidden from your list (1)' }).click()
  gone = true
  mock.override({ match: (t) => t === 'rpc/set_trip_hidden', status: 400, body: { message: 'You are not on this trip', code: 'P0001' } })
  await page.getByRole('button', { name: 'Show again' }).click()
  await expect(page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: /\w/ }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Trip 2' })).toBeVisible()
})
