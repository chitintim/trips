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
import './cases/needsYou'
import './cases/emails'
import './cases/essentials'
import './cases/people'
import './cases/emailReply'
import './cases/uxP2'
import './cases/uxP5'
import './cases/uxP6'
import './cases/uxP7'
import './cases/uxP9'
import './cases/uxP10'
import './cases/w2W1'
import './cases/w2W2'
import './cases/w2W3'
import './cases/w2W4'
import './cases/w2W5'
import './cases/w2W6'
import './cases/w2W7'
import './cases/f2X1'
import './cases/f2X2'
import './cases/f2X3'
import './cases/f2X4'
import './cases/f2X5'
import './cases/f2X6'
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
