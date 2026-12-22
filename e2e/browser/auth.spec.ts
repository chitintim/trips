/** supabase-js against the mock: restoring a session, renewing it, signing in and out, and a realtime socket that cannot connect. */
import { test, expect, signIn, ID } from '../support/test'
import { STORAGE_KEY } from '../support/env'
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
  test.fixme(process.env.REDESIGN !== '1', 'needs D1 and D11')
  await signIn(page, mock)
  await page.goto(T)
  await tab(page, 'Money').click()
  await openTripMenuItem(page, 'Profile')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign out?' }).getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible()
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
