/** The invite page with a stale sign-in and a token service that hangs, drops or errors always ends with a way on (review 131, S1). */
import { test, expect, ID } from '../support/test'
import { address } from '../support/app'
import { STORAGE_KEY } from '../support/env'
import { sessionFor, type MockBackend } from '../support/mock'
import type { Page } from '@playwright/test'

async function stale(page: Page, mock: MockBackend) {
  mock.currentUserId = ID.pat
  const s = { ...sessionFor(mock.user()), expires_at: Math.floor(Date.now() / 1000) - 3600 }
  await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem(k, v) } }, [STORAGE_KEY, JSON.stringify(s)] as const)
}

const WAYS = [
  ['hangs', { delay: 60_000 }],
  ['drops', { abort: true }],
] as const

for (const [name, way] of WAYS) {
  test(`a token service that ${name}: the invitation, and a way on within 10 seconds`, async ({ page, mock }) => {
    await stale(page, mock)
    mock.override({ match: (t) => t === 'auth/v1/token', ...way })
    await page.goto('/join/SOMECODE1')
    const signIn = page.getByRole('button', { name: 'Sign in to join' })
    await expect(signIn).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText("We couldn’t check your sign-in just now.")).toBeVisible()
    await expect(page.getByText(/Joining doesn't say you're coming/)).toBeVisible()
    await signIn.click()
    await expect.poll(() => address(page)).toBe('/login')
    await expect(page.getByLabel(/^Email/)).toBeVisible()
  })
}

for (const [name, status] of [['errors (500)', 500], ['is busy (503)', 503]] as const) {
  test(`a token service that ${name}: a button within 10 seconds, whichever invitation is shown`, async ({ page, mock }) => {
    await stale(page, mock)
    mock.override({ match: (t) => t === 'auth/v1/token', status, body: {} })
    await page.goto('/join/SOMECODE1')
    await expect(page.getByRole('button', { name: /^(Sign in to join|Join this trip)/ })).toBeVisible({ timeout: 10_000 })
  })
}

test('a refused sign-in gives the signed-out invitation', async ({ page, mock }) => {
  await stale(page, mock)
  mock.override({ match: (t) => t === 'auth/v1/token', status: 400, body: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' } })
  await page.goto('/join/SOMECODE1')
  await expect(page.getByRole('button', { name: 'Join this trip' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
})

test('signed in, and the question "am I already on it?" never answered: the join button still comes', async ({ page, mock }) => {
  mock.currentUserId = ID.pat
  const s = { ...sessionFor(mock.user()), expires_at: Math.floor(Date.now() / 1000) + 3600 }
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [STORAGE_KEY, JSON.stringify(s)] as const)
  mock.override({ match: (t, m) => t === 'rest/trip_participants' && m === 'GET', delay: 60_000 })
  await page.goto('/join/SOMECODE1')
  await expect(page.getByRole('button', { name: /^Join this trip/ })).toBeVisible({ timeout: 10_000 })
})
