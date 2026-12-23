// The contract layer: the app's REAL builders and data functions, against the REAL database functions, constraints, policies and triggers.
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'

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

beforeAll(buildWorld)
beforeEach(() => sb.reset())
const seen = new Set<string>()
afterEach(() => {
  for (const c of sb.calls) if (!c.error) seen.add(c.kind === 'table' ? `${c.name}:${c.op}` : c.kind === 'rpc' ? c.name : `${c.kind}:${c.name}`)
  noFailures()
})
coverage(seen)
afterAll(() => undefined)
