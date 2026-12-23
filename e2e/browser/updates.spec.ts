/** Lazy routes and what happens around a deploy: a piece that fails to load, a stale page, a newer version. */
import { devices, type BrowserContextOptions, type Page } from '@playwright/test'
import { test, expect, signIn, ID } from '../support/test'
import { tab } from '../support/app'
import { flakyHost } from '../support/flakyHost'
import { sessionFor } from '../support/mock'
import { STORAGE_KEY } from '../support/env'

/** Page loads after a failed piece: exactly one refresh at most (main.tsx and index.html's self-heal share one mark), and then the count stands still. */
async function expectLoadsToStop(page: Page, loads: () => number) {
  await page.waitForTimeout(3500)
  const settled = loads()
  expect(settled, 'the first load and at most one refresh').toBeLessThanOrEqual(2)
  await page.waitForTimeout(2000)
  expect(loads(), 'no reload loop').toBe(settled)
}

/** Page loads (not in-app navigations) since this was called. */
function countLoads(page: Page) {
  const loads: string[] = []
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) loads.push(r.url())
  })
  return () => loads.length
}

test('every lazy screen fetches its own chunk and renders', async ({ page, mock, problems }) => {
  const chunks: string[] = []
  page.on('request', (r) => {
    const m = /\/assets\/([A-Za-z]+)-[\w-]+\.js$/.exec(new URL(r.url()).pathname)
    if (m) chunks.push(m[1])
  })
  for (const [path, chunk] of [
    ['/login', 'Login'],
    ['/signup', 'Signup'],
    ['/forgot-password', 'ForgotPassword'],
    ['/reset-password', 'ResetPassword'],
    ['/join/LINKCODE1', 'JoinTrip'],
  ] as const) {
    await page.goto(path)
    await expect.poll(() => chunks).toContain(chunk)
    await expect(page.locator('#root h1, #root h2').first()).toBeVisible()
    // Let the screen's own requests finish: WebKit reports a request cut off by the next navigation as a page error.
    await page.waitForLoadState('networkidle')
  }
  await signIn(page, mock, 'participant')
  for (const [path, chunk] of [
    ['/', 'Dashboard'],
    ['/share?url=https%3A%2F%2Fexample.com%2Fx', 'SharePage'],
    [`/${ID.tripPlan}`, 'TripDetail'],
  ] as const) {
    await page.goto(path)
    await expect.poll(() => chunks).toContain(chunk)
    await expect(page.locator('#root h1, #root h2').first()).toBeVisible()
    // Let the screen's own requests finish: WebKit reports a request cut off by the next navigation as a page error.
    await page.waitForLoadState('networkidle')
  }
  expect(problems.pageErrors).toEqual([])
})

test('a trip chunk whose connection drops once: recovered by itself, or with one tap on Reload', async ({ page, mock }) => {
  await signIn(page, mock)
  let failed = 0
  await page.route('**/assets/TripDetail-*.js', (route) => (failed++ === 0 ? route.abort('failed') : route.fallback()))
  const loads = countLoads(page)
  await page.goto(`/${ID.tripPlan}`)
  await expectLoadsToStop(page, loads)
  expect(failed).toBeGreaterThan(0)
  // WebKit under interception does not always recover alone: see the server-error test below.
  const reload = page.getByRole('button', { name: 'Reload' }).first()
  if (await reload.isVisible()) await reload.click()
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible({ timeout: 15_000 })
})

for (const tap of [false, true]) test(`a trip chunk the server refuses once (503): recovered ${tap ? 'with at most one tap on Reload' : 'without a tap'}`, async ({ browser, mock, contextOptions }) => {
  const host = await flakyHost(/\/assets\/TripDetail-/)
  // Its own context: only the mock backend is intercepted, the app's files come over a real connection.
  const context = await browser.newContext({ ...contextOptions, ...devices['iPhone 13'], defaultBrowserType: undefined, serviceWorkers: 'block' } as BrowserContextOptions)
  try {
    await context.route(/supabase\.invalid/, (route) => mock.handle(route))
    await context.addInitScript(
      ({ key, value }) => window.localStorage.setItem(key, value),
      { key: STORAGE_KEY, value: JSON.stringify(sessionFor(mock.user())) }
    )
    const page = await context.newPage()
    await page.goto(`${host.origin}/${ID.tripPlan}`)
    if (tap) {
      await page.waitForTimeout(4000) // the automatic refreshes
      const reload = page.getByRole('button', { name: 'Reload' }).first()
      if (await reload.isVisible()) await reload.click()
    }
    await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible({ timeout: 10_000 })
  } finally {
    await context.close()
    host.close()
  }
})

test('the assistant chunk refused once (503): Ask works again without reopening the app', async ({ browser, mock, contextOptions }) => {
  const host = await flakyHost(/\/assets\/ChatSheet-/)
  const context = await browser.newContext({ ...contextOptions, ...devices['iPhone 13'], defaultBrowserType: undefined, serviceWorkers: 'block' } as BrowserContextOptions)
  try {
    await context.route(/supabase\.invalid/, (route) => mock.handle(route))
    await context.addInitScript(
      ({ key, value }) => window.localStorage.setItem(key, value),
      { key: STORAGE_KEY, value: JSON.stringify(sessionFor(mock.user())) }
    )
    const page = await context.newPage()
    await page.goto(`${host.origin}/${ID.tripPlan}`)
    const ask = page.getByRole('button', { name: 'Ask the assistant' })
    await ask.click()
    await page.waitForTimeout(4000) // the automatic refresh
    if (!(await page.getByRole('dialog').isVisible())) await ask.click()
    await expect(page.getByRole('dialog').locator('textarea')).toBeVisible({ timeout: 10_000 })
  } finally {
    await context.close()
    host.close()
  }
})

test('a trip chunk that always fails: a plain reload message, no loop', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.route('**/assets/TripDetail-*.js', (route) => route.abort('failed'))
  const loads = countLoads(page)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByRole('button', { name: 'Reload' }).or(page.getByRole('link', { name: 'Reload' })).first()).toBeVisible({ timeout: 15_000 })
  await expectLoadsToStop(page, loads)
  await expect(page.locator('#root')).not.toBeEmpty()
  await expect(page.getByText(/dynamically imported|module script/i)).toHaveCount(0)
})

test('a sheet chunk that fails once: the page refreshes, stops, and the sheet opens on the next tap', async ({ page, mock }) => {
  await signIn(page, mock)
  let failed = 0
  await page.route('**/assets/ChatSheet-*.js', (route) => (failed++ === 0 ? route.abort('failed') : route.fallback()))
  const loads = countLoads(page)
  await page.goto(`/${ID.tripPlan}`)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  // The app reloads itself (vite:preloadError, and index.html's self-heal may ask for the same refresh).
  await expect.poll(loads).toBeGreaterThan(1)
  await expectLoadsToStop(page, loads)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await expect(page.getByRole('dialog')).toContainText(/ask/i)
})

test('a sheet chunk that keeps failing: the reload message is on screen', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.route('**/assets/ChatSheet-*.js', (route) => route.abort('failed'))
  const loads = countLoads(page)
  await page.goto(`/${ID.tripPlan}`)
  const ask = page.getByRole('button', { name: 'Ask the assistant' })
  await ask.click()
  await expect.poll(loads).toBeGreaterThan(1)
  await page.waitForTimeout(3500)
  await ask.click()
  await expect(page.getByRole('heading', { name: /new version/i })).toBeInViewport({ timeout: 5_000 })
})

test('opening a not-yet-loaded sheet while offline keeps the app on screen', async ({ page, context, mock }) => {
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await page.waitForLoadState('networkidle')
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Ask the assistant' }).click()
  await page.waitForTimeout(4000)
  await expect(page.getByRole('heading', { name: 'Alpine Planning', includeHidden: true })).toBeAttached({ timeout: 2_000 })
  // The app says so itself, where it can be seen, and carries on when the connection is back.
  await expect(page.getByRole('dialog').getByRole('heading', { name: /offline/i })).toBeInViewport()
  await context.setOffline(false)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible({ timeout: 15_000 })
})

/** index.html as an old cached copy would be: it asks for an entry script that the deploy has removed. */
async function serveStaleIndex(page: Page, times: number) {
  let served = 0
  await page.route(
    (url) => url.hostname === 'localhost' && url.pathname === '/login',
    async (route) => {
      if (route.request().resourceType() !== 'document' || served >= times) return route.fallback()
      served++
      const response = await route.fetch()
      const html = (await response.text()).replace(/\/assets\/index-[\w-]+\.js/, '/assets/index-GONE0000.js')
      await route.fulfill({ response, body: html })
    }
  )
  await page.route('**/assets/index-GONE0000.js', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: 'not found' }))
}

test('a stale page heals itself with one refresh', async ({ page, problems }) => {
  await serveStaleIndex(page, 1)
  const loads = countLoads(page)
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: /welcome back/i })).toBeVisible({ timeout: 15_000 })
  expect(loads()).toBe(2)
  expect(problems.csp, 'the inline self-heal script is allowed by its hash').toEqual([])
})

test('a page that stays stale refreshes once, then offers Reload and stops', async ({ page }) => {
  await serveStaleIndex(page, Infinity)
  const loads = countLoads(page)
  await page.goto('/login')
  await expect(page.locator('#bundle-heal-msg').getByRole('link', { name: 'Reload' })).toBeVisible({ timeout: 15_000 })
  await page.waitForTimeout(3000)
  expect(loads()).toBe(2)
})

test('a newer build shows the banner, and Reload loads once', async ({ page, mock }) => {
  await signIn(page, mock)
  await page.route('**/version.json*', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ build: 'a-newer-build', builtAt: new Date().toISOString() }) }))
  await page.goto(`/${ID.tripPlan}`)
  await expect(page.getByText('A new version is available.')).toBeVisible()
  const loads = countLoads(page)
  await page.getByRole('button', { name: 'Reload' }).click()
  await expect.poll(loads).toBe(1)
  await expect(page.getByRole('heading', { name: 'Alpine Planning' })).toBeVisible()
  await page.waitForTimeout(1500)
  expect(loads()).toBe(1)
})

test('the service worker is registered by the built app', async ({ page, mock, browserName }) => {
  test.skip(browserName === 'webkit', 'service workers are blocked there so that the mock backend can answer')
  await signIn(page, mock)
  await page.goto(`/${ID.tripPlan}`)
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => new URL((r.active ?? r.installing ?? r.waiting)!.scriptURL).pathname))).toEqual(['/sw.js'])
  await tab(page, 'Money').click()
  await page.reload()
  await expect(page.getByRole('button', { name: /Record a payment/ })).toBeVisible()
})
