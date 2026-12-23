// The contract layer: the app's REAL builders and data functions, against the REAL database functions, constraints, policies and triggers.
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'

vi.mock('../../../src/lib/supabase', async () => {
  const { clientProxy } = await import('./world')
  return { supabase: clientProxy }
})
vi.mock('../../../src/hooks/useAuth', async () => {
  const world = await import('./world')
  return { useAuth: () => ({ user: world.sb.uid ? { id: world.sb.uid } : null, session: null, loading: false }) }
})

import { buildWorld, sb } from './world'
import { noFailures } from './harness'
import './cases/money'
import './cases/payments'
import './cases/trips'
import './cases/planning'
import './cases/todos'
import './cases/assistant'
import './cases/account'
import { coverage } from './cases/coverage'
import type { Call } from './pgSupabase'

beforeAll(buildWorld)
beforeEach(() => sb.reset())
const made: Call[] = []
afterEach(() => {
  made.push(...sb.calls)
  noFailures()
})
coverage(made)
