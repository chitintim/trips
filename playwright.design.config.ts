import { defineConfig, devices } from '@playwright/test'
import { ANON_KEY, APP_PORT, APP_URL, SUPABASE_URL } from './e2e/support/env'

/**
 * Screenshots and measurements for design review (e2e/design), against the mocked backend used by e2e/browser.
 * Not a test of behaviour and not run by CI. Output goes to $DESIGN_OUT (default test-results/design).
 *
 *   E2E_PORT=4391 DESIGN_OUT=/some/folder npx playwright test -c playwright.design.config.ts
 *   DESIGN_TRIP_SET=wide ...   one set of date-tile colours: the six screens that show them, added to the folder (see e2e/design/out.ts)
 */
// WebKit cannot intercept requests once a service worker controls the page, so workers are blocked.
const iphone = { ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, screen: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block' as const }

export default defineConfig({
  testDir: './e2e/design',
  // ruler.pw.ts beside it tests the ruler itself, and runs with the browser tests.
  testMatch: 'capture.spec.ts',
  outputDir: './test-results/design-run',
  globalSetup: './e2e/design/setup.ts',
  globalTeardown: './e2e/design/summarise.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  use: { baseURL: APP_URL, trace: 'off', video: 'off', actionTimeout: 10_000, locale: 'en-GB', timezoneId: 'Europe/London', contextOptions: { reducedMotion: 'reduce' } },
  projects: [
    { name: 'iphone-light', use: { ...iphone, colorScheme: 'light' } },
    { name: 'iphone-dark', use: { ...iphone, colorScheme: 'dark' } },
    // Measurements only (see capture.spec.ts): the narrowest phone the design allows for.
    { name: 'iphone-320', use: { ...iphone, viewport: { width: 320, height: 844 }, screen: { width: 320, height: 844 }, colorScheme: 'light' } },
    // Pictures only (see large.ts).
    { name: 'iphone-large', use: { ...iphone, colorScheme: 'light' } },
    { name: 'desktop-light', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', colorScheme: 'light' } },
  ],
  webServer: {
    command: `npx vite build && npx vite preview --port ${APP_PORT} --strictPort`,
    url: APP_URL,
    reuseExistingServer: false,
    timeout: 180_000,
    env: { VITE_BASE: '/', VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY },
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
