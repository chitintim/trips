// @vitest-environment happy-dom
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
const state = vi.hoisted(() => ({ role: 'organizer', site: 'member', people: [] as Array<{ user_id: string; active: boolean; role: string; user: { deleted_at?: string } }> }))
vi.mock('./useTrip', () => ({
  useParticipants: () => ({ data: [{ user_id: 'me', active: true, role: state.role, user: {} }, ...state.people] }),
  useCurrentUserRow: () => ({ data: { id: 'me', role: state.site } }),
}))

import { resetSupabaseMock, supabaseMock } from '../../test/supabaseMock'
import { renderHookWithProviders } from '../../test/renderWithProviders'
import { useTripEmails, useUnplacedPeople } from './useTripContacts'

const person = (user_id: string, user: { deleted_at?: string } = {}) => ({ user_id, active: true, role: 'participant', user })
const pause = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  resetSupabaseMock()
  Object.assign(state, { role: 'organizer', site: 'member', people: [person('sam'), person('kim'), person('del', { deleted_at: 'x' })] })
})

describe('useTripEmails', () => {
  it('gives an organiser the addresses; hasJoined is false only for an active person left out of the answer', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: [{ user_id: 'me', email: 'me@example.test' }, { user_id: 'sam', email: 'sam@example.test' }], error: null })
    const h = renderHookWithProviders(() => useTripEmails('t1'))
    expect(h.result.current.hasJoined('kim')).toBe(true) // unknown so far
    await waitFor(() => expect(h.result.current.available).toBe(true))
    expect(h.result.current.emailOf('sam')).toBe('sam@example.test')
    expect(h.result.current.emailOf('kim')).toBeNull()
    expect(['sam', 'kim', 'del', 'stranger'].map(h.result.current.hasJoined)).toEqual([true, false, true, true])
    expect(h.queryClient.getQueryCache().getAll()[0].queryKey.slice(0, 3)).toEqual(['trip', 't1', 'emails'])
  })

  it('does not call somebody added since the question was asked "not joined"', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: [{ user_id: 'me', email: 'me@example.test' }], error: null })
    const h = renderHookWithProviders(() => useTripEmails('t1'))
    await waitFor(() => expect(h.result.current.available).toBe(true))
    supabaseMock.rpc.mockReturnValue(new Promise(() => {}))
    state.people = [...state.people, person('new')] // another organiser adds them while the list is open
    h.rerender()
    expect(h.result.current.hasJoined('new')).toBe(true)
    expect(h.result.current.hasJoined('sam')).toBe(false)
  })

  it('is asked by nobody who does not organise the trip, and by a site admin', async () => {
    state.role = 'participant'
    supabaseMock.rpc.mockResolvedValue({ data: [], error: null })
    const h = renderHookWithProviders(() => useTripEmails('t1'))
    await pause()
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
    expect(h.result.current).toMatchObject({ available: false })
    state.site = 'admin'
    h.rerender()
    await waitFor(() => expect(h.result.current.available).toBe(true))
  })

  it('is not available, and no error, on a database without the function', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } })
    const h = renderHookWithProviders(() => useTripEmails('t1'))
    await pause()
    expect(h.result.current.available).toBe(false)
    expect(h.result.current.hasJoined('sam')).toBe(true)
  })
})

describe('useUnplacedPeople', () => {
  it('reads the list, gives a place, and reads it again; somebody else having given it first is not an error', async () => {
    let ids = ['sam']
    supabaseMock.rpc.mockImplementation(async (fn: string) => (fn === 'get_unplaced_people' ? { data: ids.map((user_id) => ({ user_id })), error: null } : { data: false, error: null }))
    const h = renderHookWithProviders(() => useUnplacedPeople('t1'))
    await waitFor(() => expect(h.result.current.ids).toEqual(['sam']))
    ids = []
    await act(() => h.result.current.give('sam'))
    expect(supabaseMock.rpc).toHaveBeenCalledWith('grant_trip_place', { p_trip_id: 't1', p_user_id: 'sam' })
    await waitFor(() => expect(h.result.current.ids).toEqual([]))
  })

  it.each([
    [{ hint: 'not_organizer', code: '42501', message: 'x' }, 'Only an organiser can give somebody a place.'],
    [{ hint: 'not_on_trip', code: 'P0002', message: 'x' }, 'That person is no longer on this trip.'],
    [{ code: 'PGRST202', message: 'x' }, "This isn't switched on yet."],
    [{ code: '57014', message: 'x' }, "Couldn't give them a place. Try again."],
  ])('refuses in words to show (%o)', async (error, words) => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => (fn === 'get_unplaced_people' ? { data: [{ user_id: 'sam' }], error: null } : { data: null, error }))
    const h = renderHookWithProviders(() => useUnplacedPeople('t1'))
    await waitFor(() => expect(h.result.current.ids).toEqual(['sam']))
    await expect(h.result.current.give('sam')).rejects.toThrow(words)
  })
})
