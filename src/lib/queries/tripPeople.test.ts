import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../reportError', () => ({ reportError: vi.fn() }))

import { resetSupabaseMock, supabaseMock } from '../../test/supabaseMock'
import { offerable } from '../deletedMember'
import { fillMissingPeople } from './tripPeople'

const fromServer = (user_id: string, full_name: string) => ({ user_id, full_name, first_name: full_name.split(' ')[0], last_name: null, avatar_url: null, avatar_data: null, on_trip: false })

beforeEach(async () => {
  resetSupabaseMock()
  await new Promise((r) => setTimeout(r, 40)) // past the window in which a read is shared
})

describe('fillMissingPeople', () => {
  it('asks nothing when every row has its person', async () => {
    const rows = [{ user_id: 'a', user: { id: 'a' } }]
    await fillMissingPeople('t1', rows.map((r) => [r, 'user', r.user_id]))
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
  })

  it('names somebody who has left, once for the trip, and a deleted account is never offered again', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: [fromServer('gone', 'Gus Long'), fromServer('del', 'Deleted member')], error: null })
    const rows = [{ user_id: 'gone', user: null }, { user_id: 'del', user: null }, { user_id: 'gone', user: null }]
    await fillMissingPeople('t1', rows.map((r) => [r, 'user', r.user_id]))
    expect(supabaseMock.rpc.mock.calls).toEqual([['get_trip_people', { p_trip_id: 't1' }]])
    expect(rows.map((r) => (r.user as unknown as { full_name: string }).full_name)).toEqual(['Gus Long', 'Deleted member', 'Gus Long'])
    expect(offerable(rows).map((r) => r.user_id)).toEqual(['gone', 'gone'])
  })

  it.each([{ code: 'PGRST202', message: 'missing' }, { code: '57014', message: 'timed out' }])('never fails and never leaves a row without a person (%o)', async (error) => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error })
    const rows = [{ user_id: 'x', user: null }]
    await fillMissingPeople('t1', rows.map((r) => [r, 'user', r.user_id]))
    expect(rows[0].user).toMatchObject({ id: 'x', full_name: null })
  })
})
