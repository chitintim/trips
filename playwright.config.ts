import { defineConfig, devices } from '@playwright/test'
import { APP_PORT } from './e2e/support/env'

// A port of this checkout's own (see e2e/support/env.ts), so the run never meets another worktree's server.
const PORT = Number(process.env.E2E_SMOKE_PORT ?? APP_PORT + 1000)

/**
 * Playwright smoke config (WSH QA gate, plan §16 "Playwright smoke" CI
 * step). Deliberately narrow in scope: this suite only exercises
 * UNAUTHENTICATED, public-by-design screens (login, redirects, manifest) --
 * it never signs in and never writes to the live database. See
 * e2e/smoke.spec.ts for the actual assertions.
 *
 * Runs against `npm run dev` (the Vite dev server), started automatically by
 * the `webServer` block below, at the app's real base path (/trips/) so
 * routing/redirect behavior matches production.
 */
export default defineConfig({
  testDir: './e2e',
  // e2e/browser runs against a production build and a mocked backend: see playwright.browser.config.ts.
  // e2e/design only takes screenshots: see playwright.design.config.ts.
  // Anchored at e2e/: a checkout in a folder called "design" (or "browser") must not ignore every test.
  // e2e/offline has its own builds and servers: see e2e/offline/playwright.config.ts.
  testIgnore: ['**/e2e/browser/**', '**/e2e/design/**', '**/e2e/offline/**'],
  timeout: 15_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Single worker: this is a small, fast smoke suite (plan: "<60s"), and a
  // single shared dev-server instance keeps things simple/deterministic.
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    // The e2e specs still address the app under /trips/, so the dev server is pinned to that base here.
    // (Production is served from "/"; flip this and e2e/*.spec.ts together.)
    command: `VITE_BASE=/trips/ npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/trips/`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
})
