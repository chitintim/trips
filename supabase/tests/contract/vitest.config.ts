// The contract tests: the app's real payload builders and data functions against the real database functions (all migrations, the unapplied ones too).
// Part of `npm run test:db` (suite "contract"); not part of `npx vitest run`, which needs no database.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

export default defineConfig({
  root,
  define: { __APP_BUILD__: JSON.stringify('contract-test') },
  test: {
    environment: 'happy-dom',
    include: ['supabase/tests/contract/**/*.test.ts'],
    // Real time on purpose (not the root setup's pinned clock): the database reads the same clock.
    setupFiles: ['./supabase/tests/contract/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 240_000,
  },
})
