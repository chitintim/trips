// Test-only fallbacks so unit tests are hermetic and don't require a local
// .env file (every fresh git worktree / clone / CI run without secrets
// would otherwise fail 3 suites that transitively import src/lib/supabase.ts,
// which throws at module load if these are missing). Only applies when the
// vars are genuinely unset, so a real local .env still takes precedence.
// This does NOT touch the production runtime guard in src/lib/supabase.ts —
// the app still fails loudly on genuine misconfiguration outside tests.
process.env.VITE_SUPABASE_URL ??= 'https://test.invalid.supabase.co'
process.env.VITE_SUPABASE_ANON_KEY ??= 'test-anon-key-not-real'

// Pin "now" for every test (W1-A / OPS-2). The date is the same one the fixtures were written around, so
// "today", "tomorrow" and "past" mean the same thing on every machine and every day. Only Date is faked:
// setTimeout, setInterval and promises keep running normally, so async tests are unaffected.
// A test that needs the real clock calls vi.useRealTimers() inside the test (the pin comes back before the next test).
// A test that needs another "now" calls vi.setSystemTime(...) itself or vi.useFakeTimers() with its own options.
import { configure } from '@testing-library/dom'
import { afterEach, beforeEach, vi } from 'vitest'

// What `findBy` and `waitFor` wait at most for something that is coming (see testTimeout in vitest.config.ts).
configure({ asyncUtilTimeout: 10_000 })

// VITEST_PIN_NOW (an ISO instant) moves the pin for a one-off "what if it were later" run; CI never sets it.
export const PINNED_NOW = new Date(process.env.VITEST_PIN_NOW || '2026-11-16T12:00:00Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(PINNED_NOW)
})

afterEach(async () => {
  vi.useRealTimers()
  // Rendered trees are removed between tests, but only in files that run in a DOM environment.
  if (typeof document !== 'undefined') {
    const { cleanup } = await import('@testing-library/react')
    cleanup()
  }
})
