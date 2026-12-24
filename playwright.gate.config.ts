import { defineConfig, devices } from '@playwright/test'
import { ANON_KEY, APP_BIND, APP_PORT, APP_URL, SUPABASE_URL } from './e2e/support/env'

/**
 * The gate: every screen of the capture list at 390 and 320 wide, measured, and none may hold crowded targets, a stranded dot, long small text or a
 * target under 44px (review 142, 3.5). It takes no pictures. One project, its own CI job.
 *
 *   E2E_PORT=4931 npx playwright test -c playwright.gate.config.ts
 *   GATE_SCREENS=4-6,64 ...   only those screens (a value it cannot read stops the run)
 */
export default defineConfig({
  testDir: './e2e/design',
  testMatch: 'gate.pw.ts',
  outputDir: './test-results/gate',
  globalSetup: './e2e/support/buildGuard.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  reporter: 'list',
  use: { baseURL: APP_URL, trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 10_000, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' } },
  // WebKit cannot intercept requests once a service worker controls the page, so workers are blocked, as in the capture.
  projects: [{ name: 'chromium-phone', use: { ...devices['iPhone 13'], browserName: 'chromium', serviceWorkers: 'block', colorScheme: 'light' } }],
  webServer: {
    command: `npx vite build && npx vite preview --host ${APP_BIND} --port ${APP_PORT} --strictPort`,
    url: `http://${APP_BIND}:${APP_PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { VITE_BASE: '/', VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
