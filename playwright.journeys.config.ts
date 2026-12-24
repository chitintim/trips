import { defineConfig } from '@playwright/test'
import { ANON_KEY, APP_BIND, SUPABASE_URL } from './e2e/support/env'
import { BUILDS, PORTS } from './e2e/support/journeysTable'

/**
 * The journeys (before and now, side by side) and the one-answer check, against the mocked backend.
 *
 * "Before" is a build made somewhere else from the earlier commit:
 *   git archive 494579a6 | tar -x -C <folder>; cd <folder>; npm ci
 *   VITE_BASE=/ VITE_SUPABASE_URL=https://trips-mock.supabase.invalid VITE_SUPABASE_ANON_KEY=fake-anon-key-for-e2e npx vite build
 * then
 *   JOURNEYS_BEFORE_DIST=<folder>/dist npx playwright test -c playwright.journeys.config.ts
 * "Now" is built from this tree into test-results/journeys-now, unless JOURNEYS_NOW_DIST names a build. JOURNEYS_OUT: where the tables go.
 */
const before = process.env.JOURNEYS_BEFORE_DIST
if (!before) throw new Error('Set JOURNEYS_BEFORE_DIST to the dist folder of the build of the earlier commit.')
const now = process.env.JOURNEYS_NOW_DIST ?? 'test-results/journeys-now'
process.env.JOURNEYS = '1'
const env = { VITE_BASE: '/', VITE_SUPABASE_URL: SUPABASE_URL, VITE_SUPABASE_ANON_KEY: ANON_KEY }
const preview = (dist: string, port: number) => `npx vite preview --outDir ${JSON.stringify(dist)} --host ${APP_BIND} --port ${port} --strictPort`

export default defineConfig({
  testDir: './e2e/design',
  testMatch: ['journeys.pw.ts', 'one-answer.pw.ts'],
  outputDir: './test-results/journeys-run',
  globalSetup: './e2e/support/journeysTable.ts',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  use: { baseURL: BUILDS.now, browserName: 'webkit', trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 10_000, serviceWorkers: 'block' },
  webServer: [
    { command: preview(before, PORTS.before), url: `http://${APP_BIND}:${PORTS.before}`, reuseExistingServer: false, env },
    {
      command: `${process.env.JOURNEYS_NOW_DIST ? '' : `npx vite build --outDir ${now} && `}${preview(now, PORTS.now)}`,
      url: `http://${APP_BIND}:${PORTS.now}`,
      reuseExistingServer: false,
      timeout: 180_000,
      env,
    },
  ],
})
