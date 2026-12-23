/**
 * A request that would go with the anon key while a sign-in is stored now fails (lib/auth/guardAnonymous). The pages reached from a link
 * must still work for somebody signed out, somebody signed in, and somebody whose stored sign-in has run out for good.
 */
import { test, expect, signIn, ID } from '../support/test'
import { sessionFor, type MockBackend } from '../support/mock'
import { STORAGE_KEY } from '../support/env'
import type { Page } from '@playwright/test'

/** A stored sign-in whose access token is past its time, so the client renews it as it starts. */
async function seedExpired(page: Page, mock: MockBackend) {
  mock.currentUserId = ID.pat
  const session = { ...sessionFor(mock.user()), expires_at: Math.floor(Date.now() / 1000) - 60 }
  await page.addInitScript(
    ({ key, value }) => {
      if (window.sessionStorage.getItem('e2e-seeded')) return
      window.sessionStorage.setItem('e2e-seeded', '1')
      window.localStorage.setItem(key, value)
      window.sessionStorage.setItem('trips-redirect-prompted', '1')
    },
    { key: STORAGE_KEY, value: JSON.stringify(session) }
  )
}

const refuseRenewal = (mock: MockBackend) =>
  mock.override({ match: (t) => t === 'auth/v1/token', status: 400, body: { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' } })

const WHO = [
  { name: 'signed out', set: async (_page: Page, _mock: MockBackend) => {} },
  { name: 'signed in', set: async (page: Page, mock: MockBackend) => void (await signIn(page, mock, 'nora')) },
  { name: 'with a sign-in that has run out', set: async (page: Page, mock: MockBackend) => (await seedExpired(page, mock), refuseRenewal(mock)) },
]

for (const who of WHO) {
  test.describe(who.name, () => {
    test('the invite link shows the trip and offers to join', async ({ page, mock }) => {
      await who.set(page, mock)
      await page.goto('/join/ABCD1234')
      await expect(page.getByText('Alpine Planning').first()).toBeVisible()
      // Somebody already on the trip is offered the trip itself.
      await expect(page.getByRole('button', { name: who.name === 'signed in' ? 'Open the trip' : 'Join this trip' })).toBeVisible()
    })

    test('the receipt link from an email opens', async ({ page, mock }) => {
      await who.set(page, mock)
      await page.goto('/receipt#t=fake-receipt-token')
      await expect(page.getByRole('heading', { name: /Izakaya receipt/ })).toBeVisible()
    })

    test('the confirm-payment link opens and confirms', async ({ page, mock }) => {
      await who.set(page, mock)
      await page.goto('/confirm-payment#t=fake-payment-token')
      await expect(page.getByText(/£25\.00/).first()).toBeVisible()
      await page.getByRole('button', { name: 'Yes, I received it' }).click()
      await expect(page.getByText(/you've confirmed it/i)).toBeVisible()
    })

    test('the unsubscribe link opens and stops the emails', async ({ page, mock }) => {
      await who.set(page, mock)
      mock.override({ match: (t, m, body) => t === 'functions/email-unsubscribe' && (body as { action?: string } | null)?.action !== 'stop', body: { ok: true, state: 'confirm', scope: 'all', tripName: null } })
      mock.override({ match: (t, m, body) => t === 'functions/email-unsubscribe' && (body as { action?: string } | null)?.action === 'stop', body: { ok: true, state: 'stopped', scope: 'all', tripName: null } })
      await page.goto('/unsubscribe#t=fake-unsubscribe-token')
      await page.getByRole('button', { name: 'Stop these emails' }).click()
      await expect(page.getByRole('button', { name: 'Stop these emails' })).toHaveCount(0)
      await expect.poll(() => mock.writesTo('functions/email-unsubscribe').length).toBeGreaterThanOrEqual(2)
    })

    test('a password reset link takes a new password', async ({ page, mock }) => {
      await who.set(page, mock)
      mock.currentUserId = ID.pat
      const session = sessionFor(mock.user())
      mock.override({ match: (t, method) => t === 'auth/v1/user' && method === 'GET', delay: 500 })
      await page.goto(`/reset-password#access_token=${session.access_token}&refresh_token=${session.refresh_token}&expires_in=3600&token_type=bearer&type=recovery`)
      await page.locator('input[name="new-password"]').fill('fixture-password')
      await page.locator('input[name="confirm-password"]').fill('fixture-password')
      await page.getByRole('button', { name: 'Update password' }).click()
      await expect(page.getByRole('heading', { name: 'Password updated' })).toBeVisible()
    })
  })
}

test('a signed-in person joins from the link', async ({ page, mock }) => {
  await signIn(page, mock, 'nora')
  // Not on the trip yet.
  mock.db.trip_participants = mock.db.trip_participants.filter((p) => !(p.trip_id === ID.tripPlan && p.user_id === ID.nora))
  mock.override({ match: (t) => t === 'rpc/join_trip_via_link', body: ID.tripPlan })
  await page.goto('/join/ABCD1234')
  await page.getByRole('button', { name: /^Join/ }).first().click()
  await expect.poll(() => mock.writesTo('rpc/join_trip_via_link').length).toBe(1)
})

test('an expired sign-in is renewed as the app starts, and the trip is not read as empty', async ({ page, mock }) => {
  await seedExpired(page, mock)
  await page.goto(`/${ID.tripPlan}/money`)
  await expect(page.getByRole('button', { name: /How this adds up/ })).toBeVisible()
  expect(mock.refreshCount).toBeGreaterThanOrEqual(1)
  await expect(page.getByText('No expenses yet')).toHaveCount(0)
  expect(mock.log.some((l) => l.startsWith('GET rest/expenses'))).toBe(true)
})

test('when the sign-in cannot be renewed for now, the trip is never read with the anon key, and public links still work', async ({ page, mock }) => {
  await seedExpired(page, mock)
  mock.override({ match: (t) => t === 'auth/v1/token', status: 503, body: { msg: 'unavailable' } })
  await page.goto('/confirm-payment#t=fake-payment-token')
  await expect(page.getByText(/£25\.00/).first()).toBeVisible()
  await page.goto(`/${ID.tripPlan}/money`)
  await page.waitForTimeout(2500)
  await expect(page.getByText('No expenses yet')).toHaveCount(0)
  expect(mock.log.filter((l) => /^GET rest\//.test(l))).toEqual([])
})
