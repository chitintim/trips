import { defineConfig, devices } from '@playwright/test'
import { ANON_KEY, APP_BIND, APP_PORT, APP_URL, SUPABASE_URL } from './e2e/support/env'

/**
 * Signed-in browser tests (e2e/browser) against a mocked backend. The app is served the way production serves it: a real
 * build and `vite preview` at base "/", so the Content-Security-Policy, the lazy chunks and the service worker are the
 * real ones. The Supabase address is a `.invalid` host and every request off localhost is answered by the mock or
 * refused, so nothing can reach a real server. No screenshots, video or traces are written.
 *
 *   npx playwright test -c playwright.browser.config.ts
 */
export default defineConfig({
  testDir: './e2e',
  // e2e/design/ruler.pw.ts tests the capture's ruler and its wait; the capture itself has its own config.
  testMatch: ['browser/**/*.spec.ts', 'design/**/*.pw.ts'],
  // The journeys (playwright.journeys.config.ts) and the gate over every screen (playwright.gate.config.ts) have configs of their own.
  testIgnore: ['design/journeys.pw.ts', 'design/gate.pw.ts'],
  outputDir: './test-results/browser',
  globalSetup: './e2e/support/buildGuard.ts',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: 'list',
  use: {
    baseURL: APP_URL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 7_000,
  },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'chromium-phone', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
    // Playwright's WebKit cannot intercept requests once a service worker controls the page, so the mock would be bypassed. public/sw.js
    // only handles the share-target POST; the Chromium projects run with it.
    { name: 'webkit-iphone', use: { ...devices['iPhone 13'], serviceWorkers: 'block' } },
  ],
  webServer: {
    command: `npx vite build && npx vite preview --host ${APP_BIND} --port ${APP_PORT} --strictPort`,
    url: `http://${APP_BIND}:${APP_PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { VITE_BASE: '/', VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
