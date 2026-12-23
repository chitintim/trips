import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../../lib/supabase', async () => (await import('../../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../../lib/reportError', () => ({ reportError: vi.fn() }))

import { resetSupabaseMock, supabaseMock } from '../../../../test/supabaseMock'
import { fetchPayees } from './usePayees'

const row = (user_id: string) => ({ user_id, handles: { monzo: `${user_id}m` }, payment_details: { rails: [], notes: `${user_id} cash` }, added_at: null, changed_at: null })

beforeEach(() => {
  resetSupabaseMock()
  supabaseMock.auth.getSession.mockResolvedValue({ data: { session: { user: { id: 'me' } } }, error: null } as never)
})

describe('fetchPayees', () => {
  it('asks get_payees and nothing else; somebody left out of the answer is not visible, and you always are', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: [row('sam')], error: null })
    const out = await fetchPayees(['kim', 'me', 'sam'])
    expect(supabaseMock.rpc.mock.calls).toEqual([['get_payees', { p_ids: ['kim', 'me', 'sam'] }]])
    expect(supabaseMock.from).not.toHaveBeenCalled()
    expect(out.sam).toMatchObject({ visible: true, handles: { monzo: 'samm' }, other: { notes: 'sam cash' } })
    expect(out.kim).toMatchObject({ visible: false, handles: {} })
    expect(out.me.visible).toBe(true)
  })

  it('asks for more than fifty people in several calls', async () => {
    supabaseMock.rpc.mockImplementation(async (_fn: string, args: { p_ids: string[] }) => ({ data: args.p_ids.map(row), error: null }))
    const ids = Array.from({ length: 120 }, (_, i) => `u${i}`)
    const out = await fetchPayees(ids)
    expect(supabaseMock.rpc.mock.calls.map((c) => c[1].p_ids.length)).toEqual([50, 50, 20])
    expect(Object.values(out).every((p) => p.visible)).toBe(true)
  })

  it.each([
    [{ code: 'PGRST202', message: 'Could not find the function' }, "Payment details aren't available just now."],
    [{ code: '57014', message: 'timed out' }, 'timed out'],
  ])('a failed call is an error, with nothing read in its place (%o)', async (error, words) => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error })
    await expect(fetchPayees(['sam'])).rejects.toThrow(words)
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })
})
