import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // How long a test may take, not what it must show: on a loaded machine (several checkouts testing at once) the seeded 2,000-trip ledger test and
    // the first lazy screen of a cold run ran past the 5s and 1s defaults and failed once, then passed on a second run.
    testTimeout: 30_000,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
  },
})
