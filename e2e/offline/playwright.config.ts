import { defineConfig, devices } from '@playwright/test'
import { APP_URL } from './env'

/**
 * The app with no signal, with its real service worker, in WebKit and Chromium. The normal suite blocks workers in WebKit (Playwright cannot
 * intercept requests behind one), so this pass has its own builds, whose Supabase is a local server, and no request interception at all.
 *
 *   E2E_PORT=4801 npx playwright test -c e2e/offline/playwright.config.ts
 */
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: '../../test-results/offline',
  globalSetup: './build.ts',
  timeout: 90_000,
  expect: { timeout: 8_000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: APP_URL, serviceWorkers: 'allow', trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 8_000, timezoneId: 'Asia/Tokyo' },
  projects: [
    { name: 'webkit-iphone', use: { ...devices['iPhone 13'] } },
    { name: 'chromium-phone', use: { ...devices['iPhone 13'], browserName: 'chromium' } },
  ],
})
