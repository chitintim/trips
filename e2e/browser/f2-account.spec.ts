/**
 * Fix round 2, package X5: saved data stays when a refresh fails (review 143 item 10), the join page (142, 5.4; 143 item 12), the Admin tabs
 * (142, 5.2), the sign-in forms (142, 6.1), and the assistant's confirm card at large text.
 */
import type { Page } from '@playwright/test'
import { expect, ID, signIn, test } from '../support/test'
import { moveDate } from '../support/clock'
import { SUPABASE_URL } from '../support/env'
import { sessionFor, type MockBackend } from '../support/mock'

const down = (mock: MockBackend, target: string) => mock.override({ match: (t) => t === target, status: 500, body: { message: 'down' } })

/** The refresh has failed: what the screen does next is its answer (a moment for any retry). */
async function failedTwice(page: Page, rpc: string, start: () => Promise<unknown>) {
  let failed = 0
  page.on('response', (r) => {
    if (r.url().endsWith(`/rpc/${rpc}`) && r.status() === 500) failed++
  })
  await start()
  await expect.poll(() => failed, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(2_500)
}

const tab = (page: Page, name: string | RegExp) => page.getByRole('tab', { name, exact: true })

test.describe('saved data stays on screen when a refresh fails', () => {
  test('Admin, Health', async ({ page, mock }) => {
    await signIn(page, mock, 'organiser')
    await page.goto('/admin')
    await expect(page.getByTestId('health-reminders')).toBeVisible()
    down(mock, 'rpc/admin_health')
    await failedTwice(page, 'admin_health', () => page.getByRole('button', { name: 'Check again' }).click())
    await expect(page.getByTestId('health-reminders')).toBeVisible()
    await expect(page.getByText("Couldn't load the health report", { exact: false })).toHaveCount(0)
  })

  for (const [name, path, label, rpc, there, error] of [
    ['AI usage', '/admin?tab=aiUsage', 'AI usage', 'admin_ai_usage_summary', /AI usage, last/, "Couldn't load usage."],
    ['Assistant', '/admin?tab=assistant', 'Assistant', 'admin_get_chat_settings', /What the assistant does across the whole site/, "Couldn't load the assistant settings."],
  ] as const) {
    test(`Admin, ${name}`, async ({ page, mock }) => {
      await signIn(page, mock, 'organiser')
      await page.goto(path)
      await expect(page.getByText(there)).toBeVisible()
      await tab(page, 'Trips').click()
      down(mock, `rpc/${rpc}`)
      // Past its refresh time: coming back to the tab asks again.
      await moveDate(page, Date.now() + 5 * 60_000)
      await failedTwice(page, rpc, () => tab(page, label).click())
      await expect(page.getByText(there)).toBeVisible()
      await expect(page.getByText(error)).toHaveCount(0)
    })
  }

  test('Delete my account', async ({ page, mock }) => {
    await signIn(page, mock, 'participant')
    mock.override({ match: (t) => t === 'rpc/account_deletion_check', body: { deleted: false, blockers: [] } })
    await page.goto(`/?profile=1`)
    await page.getByRole('button', { name: /Delete my account/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Delete my account' })
    await expect(sheet.getByRole('textbox')).toBeVisible()
    await sheet.getByRole('textbox').fill('delete my')
    mock.overrides.length = 0
    down(mock, 'rpc/account_deletion_check')
    // The window is looked at again: the check is asked again, and fails.
    await failedTwice(page, 'account_deletion_check', () => page.evaluate(() => window.dispatchEvent(new Event('visibilitychange'))))
    await expect(sheet.getByRole('textbox')).toHaveValue('delete my')
  })
})

const LONG = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} from the organiser.`).join('\n')
const preview = (mock: MockBackend, extra: Record<string, unknown> = {}) =>
  mock.override({
    match: (t) => t === 'rpc/get_invitation_preview',
    body: [{ trip_name: 'Alpine Planning', location: 'Niseko', start_date: '2027-01-24', end_date: '2027-01-31', accent_seed: ID.tripPlan, estimated_cost: 500, cost_currency: 'GBP', confirmed_count: 3, organizer_first_name: 'Olive', ...extra }],
  })
const CONSENT = /People on this trip can see your name/

test.describe('the join page', () => {
  for (const [width, height] of [
    [390, 844],
    [390, 664],
    [320, 568],
  ]) {
    test(`at ${width} x ${height} the button and who sees your details are in view at rest, and the card scrolls clear of them`, async ({ page, mock }) => {
      test.skip(test.info().project.name === 'chromium-desktop', 'phone sizes')
      preview(mock, { organizer_message: LONG, places_left: 2, reply_by: '2027-01-10' })
      await page.setViewportSize({ width, height })
      await page.goto('/join/LINKCODE1')
      const button = page.getByRole('button', { name: 'Join this trip' })
      await expect(button).toBeInViewport({ ratio: 1 })
      await expect(page.getByText(CONSENT)).toBeInViewport({ ratio: 1 })
      const signInLine = page.getByText('to join with your existing account.', { exact: false })
      await signInLine.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().bottom))
      const [line, foot] = await Promise.all([signInLine.boundingBox(), page.locator('[data-join-foot]').boundingBox()])
      expect(line!.y + line!.height).toBeLessThanOrEqual(foot!.y + 1)
    })
  }

  test('a long message shows four lines and "Read more", which opens it in place and keeps the focus', async ({ page, mock }) => {
    preview(mock, { organizer_message: LONG })
    await page.goto('/join/LINKCODE1')
    const message = page.getByText('Line 1 from the organiser.', { exact: false })
    const more = page.getByRole('button', { name: 'Read more' })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    const lines = () => message.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))
    expect(await lines()).toBe(4)
    // By keyboard: this WebKit does not move the focus to a button that is clicked.
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(more).toBeFocused()
    expect(await lines()).toBe(12)
  })

  test('a message of six lines is shown whole', async ({ page, mock }) => {
    preview(mock, { organizer_message: LONG.split('\n').slice(0, 6).join('\n') })
    await page.goto('/join/LINKCODE1')
    await expect(page.getByText('Line 6 from the organiser.', { exact: false })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Read more' })).toHaveCount(0)
  })

  for (const [name, extra, undecided] of [
    ['dates still being chosen are said so', { dates_pending: true }, true],
    ['decided dates are shown', { dates_pending: false }, false],
    ['a database that does not say shows the dates', {}, false],
    ['a null answer shows the dates', { dates_pending: null }, false],
  ] as const) {
    test(name, async ({ page, mock }) => {
      preview(mock, extra)
      await page.goto('/join/LINKCODE1')
      await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
      await expect(page.getByText('24–31 Jan 2027')).toHaveCount(undecided ? 0 : 1)
      await expect(page.getByText('Dates not decided yet')).toHaveCount(undecided ? 1 : 0)
      await expect(page.getByText("You can help choose once you've joined.")).toHaveCount(undecided ? 1 : 0)
    })
  }
})

/**
 * Review 143 item 17: somebody who already has an account and signs up from a trip's link is emailed a sign-in code by the server. The screens and
 * words are those of a new account; the code signs them in, their name, picture and password are left as they are, and they end on the trip.
 */
test.describe('signing up from a trip link', () => {
  const HOUR = 3_600_000
  const when = (ms: number) => new Date(Date.now() - ms).toISOString()
  const CASES = [
    { name: 'a new address', confirmedAt: () => when(0), existing: false },
    { name: 'an address that signed up and never confirmed', confirmedAt: () => when(0), existing: false },
    { name: 'an address with a confirmed account', confirmedAt: () => when(30 * 24 * HOUR), existing: true },
  ]
  for (const c of CASES) {
    test(`${c.name}: the same screens, and they end on the trip`, async ({ page, mock }) => {
      mock.currentUserId = ID.nora
      const me = mock.user()
      mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string }).action === 'check', body: { status: 'valid', invitation_id: 'inv-1', trip_id: ID.tripPlan } })
      mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string }).action === 'signup', body: { status: 'verify', email_sent: true, invitation_id: 'inv-1', trip_id: ID.tripPlan } })
      const session = sessionFor(me)
      Object.assign(session.user, { email_confirmed_at: c.confirmedAt(), last_sign_in_at: when(0) })
      mock.override({ match: (t) => t === 'auth/v1/verify', body: session })
      mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
      const kept = { full_name: me.full_name, first_name: me.first_name, avatar_url: me.avatar_url, avatar_data: me.avatar_data }
      const changes = accountChanges(page)
      await page.goto('/signup?code=LINKCODE1')
      await page.getByRole('textbox', { name: 'Email' }).fill(me.email)
      await page.getByRole('textbox', { name: 'First name' }).fill('Typed')
      await page.getByRole('textbox', { name: 'Last name' }).fill('Name')
      await page.getByRole('button', { name: 'More choices', exact: false }).click()
      await page.getByLabel('Password', { exact: true }).fill('fixture-password')
      await page.getByRole('button', { name: 'Send my code' }).click()
      // The request first, so that a failure says which half was lost: the tap, or the drawing of the answer (seen in CI, cause not known).
      await expect.poll(() => mock.writesTo('functions/invite-signup').filter((w) => (w.body as { action?: string }).action === 'signup').length).toBe(1)
      await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
      await expect(page.getByText(`Sent to ${me.email}.`)).toBeVisible()
      await page.getByRole('textbox', { name: '6-digit code' }).fill('123456')
      await page.getByRole('button', { name: 'Verify and create my account' }).click()
      if (c.existing) await expect(page.getByText(HAD_ACCOUNT)).toBeVisible()
      await page.getByRole('button', { name: c.existing ? 'Open the trip' : /Continue|trip|Let/i }).first().click()
      await expect(page).toHaveURL(new RegExp(`/${ID.tripPlan}`))
      await expect.poll(() => mock.writesTo('rpc/join_trip_via_link').length).toBe(1)
      if (c.existing) {
        expect(changes, 'no password and no profile write for the account they already had').toEqual([])
        expect(mock.db.users.find((u) => u.id === ID.nora)).toMatchObject(kept)
      } else {
        expect(changes).toEqual(expect.arrayContaining(['PUT /auth/v1/user', 'PATCH /rest/v1/users']))
        await expect(page.getByText(HAD_ACCOUNT)).toHaveCount(0)
      }
    })
  }

  test('the emailed link tells somebody who had an account the same, and changes nothing on it', async ({ page, mock }) => {
    mock.currentUserId = ID.nora
    const me = mock.user()
    const session = sessionFor(me)
    Object.assign(session.user, { email_confirmed_at: when(30 * 24 * HOUR), last_sign_in_at: when(0) })
    mock.override({ match: (t, method) => t === 'auth/v1/user' && method === 'GET', body: session.user })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    await page.addInitScript(
      (pending) => {
        if (!window.sessionStorage.getItem('seeded')) window.localStorage.setItem('trips:pending-signup', pending)
        window.sessionStorage.setItem('seeded', '1')
      },
      JSON.stringify({ invitationId: 'inv-1', code: 'LINKCODE1', email: me.email, tripId: ID.tripPlan, firstName: 'Typed', lastName: 'Name', avatarData: null })
    )
    const changes = accountChanges(page)
    await page.goto(`/#access_token=${session.access_token}&refresh_token=${session.refresh_token}&expires_in=3600&token_type=bearer&type=magiclink`)
    await expect(page.getByText(HAD_ACCOUNT)).toBeVisible()
    await page.getByRole('button', { name: 'Open the trip' }).click()
    await expect(page).toHaveURL(new RegExp(`/${ID.tripPlan}`))
    expect(changes).toEqual([])
  })

  test('"Send the code again" asks invite-signup again, which sends to an address that has an account too', async ({ page, mock }) => {
    mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string }).action === 'check', body: { status: 'valid', invitation_id: 'inv-1', trip_id: ID.tripPlan } })
    mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string }).action === 'signup', body: { status: 'verify', email_sent: true, invitation_id: 'inv-1', trip_id: ID.tripPlan } })
    const sent: Array<Record<string, unknown>> = []
    const direct: string[] = []
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (!r.url().startsWith(SUPABASE_URL) || r.method() !== 'POST') return
      if (path.endsWith('/functions/v1/invite-signup') && r.postDataJSON().action === 'signup') sent.push(r.postDataJSON())
      if (/\/auth\/v1\/(resend|otp)$/.test(path)) direct.push(path)
    })
    await page.goto('/signup?code=LINKCODE1')
    await page.getByRole('textbox', { name: 'Email' }).fill('olive@example.test')
    await page.getByRole('textbox', { name: 'First name' }).fill('Typed')
    await page.getByRole('textbox', { name: 'Last name' }).fill('Name')
    await page.getByRole('button', { name: 'Send my code' }).click()
    // The request first: if this ever fails again it says whether the tap or the drawing of the answer was lost.
    await expect.poll(() => sent.length).toBe(1)
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
    // The clock is taken over only now, for the minute's wait: everything before runs on the browser's own timers (see support/clock.ts for
    // what the stand-in timers cost on WebKit). The second already being counted is a real one; the ones after it are the stand-in's.
    await page.clock.install()
    await expect(page.getByRole('button', { name: /Send the code again \(5\ds\)/ })).toBeVisible()
    for (let i = 0; i < 61; i++) await page.clock.fastForward(1_000)
    await page.getByRole('button', { name: 'Send the code again', exact: true }).click()
    await expect(page.getByText('We’ve sent you a new code.')).toBeVisible()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    expect(direct).toEqual([])
  })
})

const HAD_ACCOUNT = "You already had an account, so you're signed in to it. Your password and name haven't changed."

/** Calls that would change the account: its sign-in (password) or its profile row. */
function accountChanges(page: Page) {
  const changes: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.url().startsWith(SUPABASE_URL) && ['PUT', 'PATCH', 'POST', 'DELETE'].includes(r.method()) && /\/(auth\/v1\/user|rest\/v1\/users|storage\/v1\/object\/.*)$/.test(path)) changes.push(`${r.method()} ${path}`)
  })
  return changes
}

test.describe('sign-in forms', () => {
  test('no password box has placeholder dots', async ({ page }) => {
    await page.goto('/login')
    await expect(page.locator('input[type=password]')).toBeVisible()
    for (const box of await page.locator('input[type=password]').all()) expect(await box.getAttribute('placeholder')).toBeNull()
  })

  test('"Send my code" with nothing typed says what is missing and moves there', async ({ page, mock }) => {
    mock.override({ match: (t) => t === 'functions/invite-signup', body: { status: 'valid', invitation_id: 'inv-1', trip_id: ID.tripPlan } })
    await page.goto('/signup?code=LINKCODE1')
    await page.getByRole('button', { name: 'Send my code' }).click()
    const email = page.getByRole('textbox', { name: 'Email' })
    await expect(email).toBeFocused()
    await expect(email).toHaveAttribute('aria-invalid', 'true')
  })
})

test('Admin: the Health tab says how many checks to look at, and trip dates read as a range', async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  await page.goto('/admin')
  await expect(tab(page, /Health.*1 to check/)).toBeVisible()
  const trip = mock.db.trips.find((t) => t.id === ID.tripPlan)!
  Object.assign(trip, { start_date: '2027-01-24', end_date: '2027-01-31' })
  await tab(page, 'Trips').click()
  await expect(page.getByText('24–31 Jan 2027').filter({ visible: true }).first()).toBeVisible()
})

/** The Ask sheet with a confirm card at 320 x 568 and 200% text: its button can be reached and pressed. */
for (const [name, action, button, write] of [
  ['Add to-do', { kind: 'add_todo', params: { title: 'Bring the adapters', notes: null, mode: 'person', person_id: ID.pat, before_trip: false, due_date: null, section_id: null }, basis: {} }, 'Add to-do', 'rest/trip_actions'],
  ['I’m in', { kind: 'rsvp', params: { answer: 'in', status: 'confirmed', user_id: ID.pat }, basis: { previous_status: 'pending', will_waitlist: false } }, 'I agree: I’m in', 'rest/trip_participants'],
] as const) {
  test(`at 320 x 568 and 200% text "${name}" on a confirm card can be pressed`, async ({ page, mock }) => {
    test.skip(test.info().project.name === 'chromium-desktop', 'a phone size')
    await signIn(page, mock, 'participant')
    Object.assign(mock.db.trip_participants.find((p) => p.trip_id === ID.tripPlan && p.user_id === ID.pat)!, { confirmation_status: 'pending', confirmed_at: null })
    const turn = '00000000-0000-4000-9000-00000000d001'
    const card = { id: '00000000-0000-4000-9000-00000000c001', trip_id: ID.tripPlan, user_id: ID.pat, turn_id: turn, preview: {}, requires: 'review', status: 'proposed', result: null, error: null, edited: false, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(), started_at: null, finished_at: null, ...action }
    mock.db.chat_actions.push(card)
    for (const [role, content] of [['user', 'please'], ['assistant', 'Here is a card. '.repeat(12)]]) {
      mock.db.trip_chat_messages.push({ id: `${turn}-${role}`, trip_id: ID.tripPlan, role, content, user_id: ID.pat, thread_user_id: ID.pat, turn_id: turn, metadata: null, created_at: new Date().toISOString() })
    }
    for (const rpc of ['begin_chat_action', 'finish_chat_action']) mock.override({ match: (t) => t === `rpc/${rpc}`, body: rpc === 'begin_chat_action' ? { started: true, reason: null, action: null } : { finished: true, reason: null, action: null } })
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto(`/${ID.tripPlan}`)
    await page.addStyleTag({ content: 'html{font-size:200% !important}' })
    await page.getByRole('button', { name: 'Ask the assistant' }).click()
    const press = page.getByTestId('action-card').getByRole('button', { name: button })
    await press.scrollIntoViewIfNeeded()
    await expect(press).toBeInViewport({ ratio: 1 })
    // Nothing lies over it: a real press, not a forced one.
    await press.click({ timeout: 3_000 })
    await expect.poll(() => mock.writes.filter((w) => w.target === write).length).toBeGreaterThan(0)
  })
}
