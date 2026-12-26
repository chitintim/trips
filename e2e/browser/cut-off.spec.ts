/** What the page-error check lets through (support/cutOff.ts): only a request refused because the test is leaving the page, and nothing else. */
import type { Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { SUPABASE_URL } from '../support/env'

/** Asks the backend for something (and throws, if asked to) at the moment the page is left. */
const askOnLeaving = (page: Page, andThrow = false) =>
  page.evaluate(
    ({ url, andThrow }) =>
      addEventListener('pagehide', () => {
        void fetch(`${url}/rest/v1/places?select=*`).catch(() => {})
        if (andThrow) queueMicrotask(() => {
          throw new Error('a fault while leaving')
        })
      }),
    { url: SUPABASE_URL, andThrow }
  )

test.beforeEach(async ({ page, mock }) => {
  await signIn(page, mock, 'organiser')
  await page.goto(`/${ID.tripPlan}/money`)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
})

test('a request refused as the test leaves the page is not counted', async ({ page, problems }) => {
  for (const leave of [() => page.goto(`/${ID.tripPlan}`), () => page.reload()]) {
    await askOnLeaving(page)
    await leave()
    await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  }
  expect(problems.pageErrors).toEqual([])
})

test('a fault thrown while leaving is counted', async ({ page, problems }) => {
  await askOnLeaving(page, true)
  await page.reload()
  await expect.poll(() => problems.pageErrors).toEqual(['Error: a fault while leaving'])
})

test('a request the browser refuses while the page stays is counted', async ({ page, problems, browserName }) => {
  test.skip(browserName !== 'webkit', 'only WebKit reports it as a page error')
  // Answered without the headers that allow it to be read.
  await page.route(`${SUPABASE_URL}/rest/v1/refused*`, (route) => route.fulfill({ status: 200, body: '[]', headers: { 'access-control-allow-origin': 'https://elsewhere.invalid' } }))
  await page.evaluate((url) => fetch(`${url}/rest/v1/refused`).catch(() => {}), SUPABASE_URL)
  await expect.poll(() => problems.pageErrors.length).toBe(1)
  expect(problems.pageErrors[0]).toContain('due to access control checks')
})

test('nor is it let through when the page reloads itself', async ({ page, problems, browserName }) => {
  test.skip(browserName !== 'webkit', 'only WebKit reports it as a page error')
  await askOnLeaving(page)
  await Promise.all([page.waitForEvent('domcontentloaded'), page.evaluate(() => void setTimeout(() => location.reload(), 0))])
  // The one asked for above, whatever else the app happened to be fetching.
  await expect.poll(() => problems.pageErrors.filter((e) => e.includes('/rest/v1/places')).length).toBe(1)
})
