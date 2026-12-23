/** supabase-js against the mock: restoring a session, renewing it, signing in and out, and a realtime socket that cannot connect. */
import type { Locator, Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { STORAGE_KEY } from '../support/env'
import { sessionFor } from '../support/mock'
import { address, openAddExpense, tab, openTripMenuItem } from '../support/app'

const T = `/${ID.tripPlan}`

test('a stored session is restored, also after a refresh', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.goto(T)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  expect(address(page)).toBe(T)
  expect(mock.refreshCount).toBe(0)
})

test('signing in with a password lands on the page first asked for', async ({ page }) => {
  await page.goto(`${T}/money`)
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel(/^Email/).fill('olive@example.test')
  await page.getByLabel(/^Password/).fill('fixture-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('button', { name: /Record a payment/ })).toBeVisible()
  expect(address(page)).toBe(`${T}/money`)
})

test('a 401 renews the token once and repeats the requests', async ({ page, mock }) => {
  const session = await signIn(page, mock)
  mock.expiredTokens.add(session.access_token)
  await page.goto(T)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Your to-dos' })).toBeVisible()
  expect(mock.refreshCount, 'one renewal for all the requests that got a 401').toBe(1)
  await expect(page.getByText(/sign-in has ended/i)).toHaveCount(0)
})

test('when the token cannot be renewed, what was typed is kept and the page says the sign-in ended', async ({ page, mock }) => {
  const session = await signIn(page, mock)
  await page.goto(`${T}/money`)
  await openAddExpense(page)
  await page.getByRole('textbox', { name: 'Amount' }).fill('12')
  await page.getByRole('textbox', { name: 'What was it for?' }).fill('Typed before expiry')
  mock.expiredTokens.add(session.access_token)
  mock.override({ match: (target) => target === 'auth/v1/token', status: 400, body: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' } })
  await page.getByRole('dialog').locator('button[type="submit"]').click()
  await expect(page.getByText(/sign-in has ended/i).first()).toBeAttached()
  await expect(page).toHaveURL(/\/money/)
  await expect(page.getByRole('textbox', { name: 'What was it for?' })).toHaveValue('Typed before expiry')
  expect(mock.writesTo('rpc/save_expense')).toHaveLength(0)
})

test('sign out clears the session and lands on the login page', async ({ page, mock }) => {
  // Sign out moved from the trip menu into Profile.
  await signIn(page, mock)
  await page.goto(T)
  await tab(page, 'Money').click()
  await openTripMenuItem(page, 'Profile')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  // somebody who has just signed out is not welcomed back
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
  expect(await page.evaluate((k) => window.localStorage.getItem(k), STORAGE_KEY)).toBeNull()
  expect(mock.signedOut).toBe(1)
  // Back does not bring the trip back.
  await page.goBack()
  await page.waitForTimeout(500)
  await expect(page.getByText('Welcome dinner')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toHaveCount(0)
})

test('a realtime socket that cannot connect does not break the page', async ({ page, mock, problems }) => {
  await signIn(page, mock)
  const sockets: string[] = []
  page.on('websocket', (ws) => sockets.push(ws.url()))
  await page.goto(T)
  await expect.poll(() => sockets.length, { timeout: 10_000 }).toBeGreaterThan(0)
  await page.waitForTimeout(3000)
  await tab(page, 'Money').click()
  await expect(page.getByRole('button', { name: /Record a payment/ })).toBeVisible()
  expect(sockets.every((u) => u.startsWith('wss://trips-mock.supabase.invalid/'))).toBe(true)
  expect(problems.pageErrors).toEqual([])
  expect(problems.csp).toEqual([])
})

/**
 * Sign-in, sign-up and reset are the documented exception to "a main button is tonal while something is missing": they keep a
 * filled button while empty, because a password manager can fill the boxes without the page hearing of it.
 */
const autofill = (page: Page, name: string, value: string, events: string[]) =>
  page.locator(`input[name="${name}"]`).evaluate(
    (el, [next, fire]) => {
      // The box's own setter, not the one React watches: what a browser does when it fills a box itself.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, next as string)
      for (const type of fire as string[]) el.dispatchEvent(new Event(type, { bubbles: true }))
    },
    [value, events] as const
  )

for (const events of [[], ['change']]) {
  test(`signing in works when the boxes are filled with ${events.length ? 'only a change event' : 'no event at all'}`, async ({ page }) => {
    await page.goto('/login')
    await autofill(page, 'username', 'olive@example.test', events)
    await autofill(page, 'current-password', 'fixture-password', events)
    const sent = page.waitForRequest((r) => r.url().includes('/auth/v1/token'))
    await page.getByRole('button', { name: 'Sign in' }).click()
    expect((await sent).postDataJSON()).toMatchObject({ email: 'olive@example.test', password: 'fixture-password' })
    await expect(page).not.toHaveURL(/\/login/)
  })
}

const filled = (button: Locator) => expect(button).not.toHaveAttribute('data-tonal')

test('sign-in while empty: a filled button, and a tap says what is missing and moves to it', async ({ page }) => {
  await page.goto('/login')
  const button = page.getByRole('button', { name: 'Sign in' })
  await filled(button)
  await button.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Email is required' })).toBeVisible()
  await expect(page.locator('#login-email')).toBeFocused()
  await page.locator('#login-email').fill('olive@example.test')
  await button.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Password is required' })).toBeVisible()
  await expect(page.locator('#login-password')).toBeFocused()
})

test('sign-up while empty: filled buttons that move to the first box missing, and boxes filled unheard are kept', async ({ page, mock }) => {
  const reply = (status: string) => ({ status, invitation_id: 'inv-1', trip_id: null, email_sent: true })
  // Two calls, in turn: the code is checked, then the account is asked for.
  mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string })?.action === 'check', body: reply('valid') })
  mock.override({ match: (t, _m, body) => t === 'functions/invite-signup' && (body as { action?: string })?.action === 'signup', body: reply('verify') })
  await page.goto('/signup')
  const next = page.getByRole('button', { name: 'Continue' })
  await filled(next)
  await next.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Invitation code is required' })).toBeVisible()
  await expect(page.getByLabel(/^Invitation code/)).toBeFocused()
  await autofill(page, 'invitation-code', 'linkcode1', [])
  await next.click()

  const send = page.getByRole('button', { name: 'Send my code' })
  await filled(send)
  await autofill(page, 'email', 'new@example.test', [])
  await send.click()
  await expect(page.locator('#signup-first-name')).toBeFocused()
  await expect(page.getByRole('alert').filter({ hasText: 'First name is required' })).toBeVisible()
  // What was filled unheard survived the redraw.
  await expect(page.locator('#signup-email')).toHaveValue('new@example.test')
  await autofill(page, 'given-name', 'Sam', [])
  await autofill(page, 'family-name', 'Sample', [])
  await send.click()
  await expect(page.getByRole('button', { name: 'Verify and create my account' })).toBeVisible()
})

test('reset while empty: a filled button that moves to the first box missing', async ({ page, mock }) => {
  // Nobody is signed in beforehand: the link's own tokens are what sign the person in, as from the email.
  const session = sessionFor(mock.user())
  // A real auth server takes a moment to answer; an instant answer lets Supabase finish with the link before the page is listening.
  mock.override({ match: (t, method) => t === 'auth/v1/user' && method === 'GET', delay: 1000 })
  await page.goto(`/reset-password#access_token=${session.access_token}&refresh_token=${session.refresh_token}&expires_in=3600&token_type=bearer&type=recovery`)
  const button = page.getByRole('button', { name: 'Update password' })
  await filled(button)
  await button.click()
  await expect(page.locator('input[name="new-password"]')).toBeFocused()
  await autofill(page, 'new-password', 'fixture-password', [])
  await button.click()
  await expect(page.locator('input[name="confirm-password"]')).toBeFocused()
  await autofill(page, 'confirm-password', 'fixture-password', [])
  await button.click()
  await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible()
})
