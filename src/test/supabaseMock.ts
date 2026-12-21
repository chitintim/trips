// A stand-in for src/lib/supabase.ts in component and hook tests (W1-A harness, OPS-5).
//
// Use it from a test file like this (vi.mock is hoisted, so the factory imports lazily):
//
//   vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
//   import { supabaseMock } from '../../test/supabaseMock'
//   supabaseMock.rpc.mockResolvedValueOnce({ data: {...}, error: null })
//
// The path in vi.mock is the one the file under test imports (relative to the TEST file).
// Every call goes through a vi.fn(), so a test can assert the exact rpc name and payload.
import { vi } from 'vitest'

export const supabaseMock = {
  rpc: vi.fn(),
  from: vi.fn(),
  functions: { invoke: vi.fn() },
  auth: {
    getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
  },
  storage: { from: vi.fn() },
  channel: vi.fn(),
  removeChannel: vi.fn(),
}

/** The module shape that `import { supabase } from '.../lib/supabase'` expects. */
export function supabaseModule() {
  return { supabase: supabaseMock }
}

/** Clear every call and queued answer between tests. */
export function resetSupabaseMock() {
  supabaseMock.rpc.mockReset()
  supabaseMock.from.mockReset()
  supabaseMock.functions.invoke.mockReset()
  supabaseMock.storage.from.mockReset()
  supabaseMock.channel.mockReset()
  supabaseMock.removeChannel.mockReset()
}
