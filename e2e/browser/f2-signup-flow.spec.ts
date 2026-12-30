/**
 * Final reviews of release 3: a sign-up is followed from its first request to its end, so a lost answer, a reload or a second tab never turns a
 * new person into "you already had an account" (159 S1); the words after a refusal are true (159 S2); and each step that replaces the screen
 * takes the keyboard to its title (161 MF4).
 */
import type { Page } from '@playwright/test'
import { expect, ID, test } from '../support/test'
import { SUPABASE_URL } from '../support/env'
import { sessionFor, type MockBackend } from '../support/mock'
import { pressTab } from '../support/keyboard'

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const HAD = "You already had an account, so you're signed in to it. Your password and name haven't changed."
const signupAction = (body: unknown, action: string) => (body as { action?: string }).action === action

/** invite-signup and Auth, with the server's one new habit: the mark is written on the account only while it is not confirmed. */
function server(mock: MockBackend, { confirmed }: { confirmed: boolean }) {
  mock.currentUserId = ID.nora
  const me = mock.user()
  const session = sessionFor(me)
  const marks: string[] = []
  const sent: string[] = []
  Object.assign(session.user, { email_confirmed_at: ago(confirmed ? 2 * HOUR : 0), last_sign_in_at: ago(0), app_metadata: { signup_flows: marks } })
  mock.override({ match: (t, _m, b) => t === 'functions/invite-signup' && signupAction(b, 'check'), body: { status: 'valid', invitation_id: 'inv-1', trip_id: ID.tripPlan } })
  mock.override({
    match: (t, _m, b) => {
      if (t !== 'functions/invite-signup' || !signupAction(b, 'signup')) return false
      const flow = (b as { flow?: string }).flow ?? ''
      sent.push(flow)
      if (!confirmed && !marks.includes(flow)) marks.push(flow)
      return true
    },
    body: { status: 'verify', email_sent: true, flow_recorded: true, invitation_id: 'inv-1', trip_id: ID.tripPlan },
  })
  return { me, session, sent, confirmNow: () => Object.assign(session.user, { email_confirmed_at: ago(2 * HOUR) }) }
}

/** Calls that would change the account: its sign-in (password) or its profile row. */
function accountChanges(page: Page): string[] {
  const seen: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith(SUPABASE_URL)) return
    const path = new URL(r.url()).pathname
    if ((r.method() === 'PUT' && path.endsWith('/auth/v1/user')) || (r.method() === 'PATCH' && path.endsWith('/rest/v1/users'))) seen.push(`${r.method()} ${path}`)
  })
  return seen
}

/** The details step by keyboard: Enter sends it. `sent` is what the server has been asked so far. */
async function sendDetails(page: Page, email: string, sent: string[]) {
  const before = sent.length
  await page.getByRole('textbox', { name: 'Email' }).fill(email)
  await page.getByRole('textbox', { name: 'First name' }).fill('Typed')
  await page.getByRole('textbox', { name: 'Last name' }).fill('Name')
  const more = page.getByRole('button', { name: 'More choices', exact: false })
  if ((await more.getAttribute('aria-expanded')) !== 'true') await more.press('Enter')
  await page.getByLabel('Password', { exact: true }).fill('fixture-password')
  await page.getByRole('button', { name: 'Send my code' }).press('Enter')
  // The request first, so that a failure says which half was lost: the key press, or the drawing of the answer (seen in CI, cause not known).
  await expect.poll(() => sent.length).toBe(before + 1)
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
}

async function typeCode(page: Page) {
  await page.getByRole('textbox', { name: '6-digit code' }).fill('123456')
  await page.getByRole('textbox', { name: '6-digit code' }).press('Enter')
}

const title = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name })

async function finishedAsNew(page: Page, changes: string[]) {
  await expect(title(page, 'Welcome, Typed')).toBeFocused()
  expect(changes).toEqual(expect.arrayContaining(['PUT /auth/v1/user', 'PATCH /rest/v1/users']))
  await expect(page.getByText(HAD)).toHaveCount(0)
}

test.describe('a new person is finished as new', () => {
  test('the first code’s answer is lost, and a second code is typed much later', async ({ page, mock }) => {
    const s = server(mock, { confirmed: false })
    mock.override({ match: (t) => t === 'auth/v1/verify', abort: true, times: 1 })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    const changes = accountChanges(page)
    await page.clock.install()
    await page.goto('/signup?code=LINKCODE1')
    await expect(title(page, 'Create your account')).toBeFocused()
    await expect(title(page, 'Create your account')).toHaveAccessibleDescription('Tell us who you are')
    await sendDetails(page, s.me.email, s.sent)
    await expect(title(page, 'Check your email')).toBeFocused()
    await expect(title(page, 'Check your email')).toHaveAccessibleDescription('Enter the 6-digit code from the email.')
    await typeCode(page)
    await expect(page.getByRole('alert')).toBeVisible()
    // The server did confirm it; the next sign-in is long after.
    s.confirmNow()
    for (let i = 0; i < 61; i++) await page.clock.fastForward(1_000)
    await page.getByRole('button', { name: 'Send the code again', exact: true }).press('Enter')
    await expect(page.getByText('We’ve sent you a new code.')).toBeVisible()
    await typeCode(page)
    await finishedAsNew(page, changes)
    expect(new Set(s.sent).size, 'one sign-up, one mark').toBe(1)
  })

  test('the page is reloaded mid-way and the details sent again', async ({ page, mock }) => {
    const s = server(mock, { confirmed: false })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    const changes = accountChanges(page)
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    s.confirmNow()
    await page.reload()
    await sendDetails(page, s.me.email, s.sent)
    await typeCode(page)
    await finishedAsNew(page, changes)
    expect(s.sent[1]).toBe(s.sent[0])
  })

  test('two tabs: the one that started first still finishes it as new', async ({ page, mock, context }) => {
    const s = server(mock, { confirmed: false })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    const changes = accountChanges(page)
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    const second = await context.newPage()
    await second.goto('/signup?code=LINKCODE1')
    await sendDetails(second, s.me.email, s.sent)
    await second.close()
    s.confirmNow()
    await typeCode(page)
    await finishedAsNew(page, changes)
  })

  test('the emailed link, opened hours later', async ({ page, mock }) => {
    const s = server(mock, { confirmed: true })
    const mark = '0123456789abcdef0123456789abcdef'
    Object.assign(s.session.user, { app_metadata: { signup_flows: [mark] } })
    mock.override({ match: (t, method) => t === 'auth/v1/user' && method === 'GET', body: s.session.user })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    await page.addInitScript(
      ([pending, flow]) => {
        if (window.sessionStorage.getItem('seeded')) return
        window.localStorage.setItem('trips:pending-signup', pending)
        window.localStorage.setItem('trips:signup-flow', flow)
        window.sessionStorage.setItem('seeded', '1')
      },
      [
        JSON.stringify({ invitationId: 'inv-1', code: 'LINKCODE1', email: s.me.email, tripId: ID.tripPlan, firstName: 'Typed', lastName: 'Name', avatarData: null }),
        JSON.stringify({ email: s.me.email, token: mark, recorded: true, at: Date.now() - 2 * HOUR }),
      ]
    )
    const changes = accountChanges(page)
    await page.goto(`/#access_token=${s.session.access_token}&refresh_token=${s.session.refresh_token}&expires_in=3600&token_type=bearer&type=magiclink`)
    await expect.poll(() => mock.writesTo('rpc/join_trip_via_link').length).toBe(1)
    await expect.poll(() => changes).toContain('PATCH /rest/v1/users')
    await expect(page.getByText(HAD)).toHaveCount(0)
  })
})

test.describe('somebody who already had an account', () => {
  test('confirmed a moment before this sign-up began: nothing is changed, and they are told on a title that has the focus', async ({ page, mock }) => {
    const s = server(mock, { confirmed: true })
    Object.assign(s.session.user, { email_confirmed_at: ago(5_000) })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    const changes = accountChanges(page)
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    await typeCode(page)
    await expect(title(page, 'You’re signed in')).toBeFocused()
    await expect(title(page, 'You’re signed in')).toHaveAccessibleDescription(HAD)
    await expect(page.getByRole('status').filter({ hasText: HAD }), 'said once, by the title’s description').toHaveCount(0)
    await expect(title(page, 'You’re signed in')).toBeInViewport()
    await pressTab(page)
    await expect(page.getByRole('button', { name: 'Open the trip' })).toBeFocused()
    expect(changes).toEqual([])
  })

  test('a join that failed for a passing reason: signed in, not "created", and Try again works', async ({ page, mock }) => {
    const s = server(mock, { confirmed: true })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', status: 500, body: { message: 'down' }, times: 1 })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: { trip_id: ID.tripPlan } })
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    await typeCode(page)
    await expect(page.getByRole('alert')).toContainText('We couldn’t register your invitation. You’re signed in to your account. Tap Try again to join the trip.')
    await expect(page.getByText('Your account was created')).toHaveCount(0)
    await page.getByRole('button', { name: 'Try again' }).press('Enter')
    await expect(title(page, 'You’re signed in')).toBeFocused()
  })

  test('a link switched off meanwhile: no "created", no Try again', async ({ page, mock }) => {
    const s = server(mock, { confirmed: true })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', status: 400, body: { code: 'P0001', message: 'revoked', hint: 'revoked' } })
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    await typeCode(page)
    await expect(title(page, 'You’re signed in')).toBeFocused()
    await expect(title(page, 'You’re signed in')).toHaveAccessibleDescription('This invite link has been switched off. Ask an organiser for a new one. Your account hasn’t changed.')
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Go to my trips' }).press('Enter')
    await expect(page).toHaveURL(/\/$/)
  })

  test('a new person whose link was used up meanwhile: the account is theirs, and nothing to try again', async ({ page, mock }) => {
    const s = server(mock, { confirmed: false })
    mock.override({ match: (t) => t === 'auth/v1/verify', body: s.session })
    mock.override({ match: (t) => t === 'rpc/join_trip_via_link', status: 400, body: { code: 'P0001', message: 'used up', hint: 'used_up' } })
    await page.goto('/signup?code=LINKCODE1')
    await sendDetails(page, s.me.email, s.sent)
    await typeCode(page)
    await expect(title(page, 'Your account is ready')).toBeFocused()
    await expect(title(page, 'Your account is ready')).toHaveAccessibleDescription('This invite link has been used by as many people as it allows. Ask an organiser for a new one. Your account was created and you’re signed in.')
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  })
})
