// @vitest-environment happy-dom
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Session } from '@supabase/supabase-js'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../offline/forget', () => ({ forgetSavedCopies: vi.fn(async () => {}), forgetKeptApp: vi.fn(async () => {}), APP_CACHE_PREFIX: 'trips-app-', savedGeneration: () => 0 }))
vi.mock('../time/myTimeZone', () => ({ reportMyTimeZone: vi.fn(async () => true) }))

import { supabaseMock } from '../../test/supabaseMock'
import { queryClient } from '../queries/queryClient'
import { reportMyTimeZone } from '../time/myTimeZone'
import { useAuth } from '../../hooks/useAuth'
import { AuthProvider } from '../../hooks/AuthProvider'
import { __resetAuthStoreForTests, handleAuthEvent, nextAuthState } from './authStore'
import { clearSessionEnded, markSessionEnded } from './sessionEnded'
import { networkStatus } from '../errors/networkStatus'
import { markUnsaved } from '../unfinishedWork'
import { forgetSavedCopies } from '../offline/forget'

const session = (id: string, token = 't1', updated = 'u1'): Session =>
  ({ access_token: token, refresh_token: 'r', expires_in: 3600, token_type: 'bearer', user: { id, updated_at: updated, email: `${id}@example.invalid` } }) as unknown as Session

function Probe({ sink }: { sink: Array<ReturnType<typeof useAuth>> }) {
  sink.push(useAuth())
  return null
}

beforeEach(async () => {
  // Let any time-zone save a previous test started finish before counting calls.
  await new Promise((r) => setTimeout(r, 15))
  __resetAuthStoreForTests()
  clearSessionEnded()
  networkStatus.reset()
  vi.clearAllMocks()
  supabaseMock.auth.getSession.mockResolvedValue({ data: { session: null }, error: null } as never)
  supabaseMock.auth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } } as never)
  supabaseMock.rpc.mockReset()
  supabaseMock.rpc.mockResolvedValue({ data: [], error: null })
})
afterEach(() => vi.useRealTimers())

describe('one auth subscription', () => {
  it('opens exactly one getSession + one onAuthStateChange however many components use useAuth', async () => {
    const a: Array<ReturnType<typeof useAuth>> = []
    const b: Array<ReturnType<typeof useAuth>> = []
    await act(async () => {
      render(
        <AuthProvider>
          <Probe sink={a} />
          <Probe sink={b} />
          <Probe sink={a} />
        </AuthProvider>,
      )
    })
    expect(supabaseMock.auth.onAuthStateChange).toHaveBeenCalledTimes(1)
    expect(supabaseMock.auth.getSession).toHaveBeenCalledTimes(1)
  })

  it('works without the provider too, and every caller sees the same user object', async () => {
    supabaseMock.auth.getSession.mockResolvedValue({ data: { session: session('u-1') }, error: null } as never)
    const a: Array<ReturnType<typeof useAuth>> = []
    const b: Array<ReturnType<typeof useAuth>> = []
    await act(async () => {
      render(<><Probe sink={a} /><Probe sink={b} /></>)
    })
    expect(supabaseMock.auth.onAuthStateChange).toHaveBeenCalledTimes(1)
    expect(a[a.length - 1].user?.id).toBe('u-1')
    expect(a[a.length - 1].user).toBe(b[b.length - 1].user)
    expect(a[a.length - 1].loading).toBe(false)
  })
})

describe('stable user', () => {
  it('keeps the same user and session objects when nothing changed, and the same user when only the token did', () => {
    const first = nextAuthState({ user: null, session: null, loading: true }, session('u-1'))
    expect(nextAuthState(first, session('u-1'))).toBe(first)
    const renewed = nextAuthState(first, session('u-1', 't2'))
    expect(renewed.user).toBe(first.user)
    expect(renewed.session).not.toBe(first.session)
  })
  it('a profile change (updated_at) or another person is a new user', () => {
    const first = nextAuthState({ user: null, session: null, loading: true }, session('u-1'))
    expect(nextAuthState(first, session('u-1', 't1', 'u2')).user).not.toBe(first.user)
    expect(nextAuthState(first, session('u-2')).user?.id).toBe('u-2')
  })
})

describe('query cache', () => {
  it('is cleared when a different person signs in, and on a deliberate sign-out, but not when the same person renews', () => {
    const clear = vi.spyOn(queryClient, 'clear').mockImplementation(() => {})
    handleAuthEvent('SIGNED_IN', session('u-1'))
    handleAuthEvent('TOKEN_REFRESHED', session('u-1', 't2'))
    expect(clear).not.toHaveBeenCalled()
    handleAuthEvent('SIGNED_IN', session('u-2'))
    expect(clear).toHaveBeenCalledTimes(1)
    handleAuthEvent('SIGNED_OUT', null)
    expect(clear).toHaveBeenCalledTimes(2)
    clear.mockRestore()
  })
})

describe('the sign-in running out underneath someone', () => {
  it('keeps the person and the cache, shows the banner state, and recovers when they sign in again', () => {
    const done = markUnsaved()
    onTestFinished(done)
    const clear = vi.spyOn(queryClient, 'clear').mockImplementation(() => {})
    handleAuthEvent('SIGNED_IN', session('u-1'))
    markSessionEnded()
    expect(networkStatus.getSnapshot().sessionEnded).toBe(true)
    handleAuthEvent('SIGNED_OUT', null)
    // Imported lazily to read the live snapshot.
    return import('./authStore').then(({ authStore }) => {
      expect(authStore.getSnapshot().user?.id).toBe('u-1')
      expect(clear).not.toHaveBeenCalled()
      handleAuthEvent('SIGNED_IN', session('u-1', 't9'))
      expect(networkStatus.getSnapshot().sessionEnded).toBe(false)
      clear.mockRestore()
    })
  })

  it('with nothing half written, their trip does not stay on screen: the sign-in page says why, and the cache is empty', async () => {
    const { authStore } = await import('./authStore')
    handleAuthEvent('SIGNED_IN', session('u-1'))
    queryClient.setQueryData(['trips'], [1])
    markSessionEnded()
    handleAuthEvent('SIGNED_OUT', null)
    expect(authStore.getSnapshot().user).toBeNull()
    expect(queryClient.getQueryData(['trips'])).toBeUndefined()
    expect(forgetSavedCopies).toHaveBeenCalled()
  })

  it('every sign-out takes the saved trips off the phone, also with the screen kept', () => {
    const done = markUnsaved()
    onTestFinished(done)
    handleAuthEvent('SIGNED_IN', session('u-1'))
    markSessionEnded()
    handleAuthEvent('SIGNED_OUT', null)
    expect(forgetSavedCopies).toHaveBeenCalled()
  })

  it('a deliberate sign-out with no expiry noticed signs out for real', async () => {
    const { authStore } = await import('./authStore')
    const clear = vi.spyOn(queryClient, 'clear').mockImplementation(() => {})
    handleAuthEvent('SIGNED_IN', session('u-1'))
    handleAuthEvent('SIGNED_OUT', null)
    expect(authStore.getSnapshot().user).toBeNull()
    expect(clear).toHaveBeenCalled()
    clear.mockRestore()
  })
})

describe('time zone', () => {
  it('is reported once per person per session, after the auth callback has returned', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    handleAuthEvent('SIGNED_IN', session('u-1'))
    handleAuthEvent('TOKEN_REFRESHED', session('u-1', 't2'))
    expect(reportMyTimeZone).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5)
    expect(reportMyTimeZone).toHaveBeenCalledTimes(1)
    expect(reportMyTimeZone).toHaveBeenCalledWith(null)
  })
  it('compares with the zone on your own row, read through get_my_profile', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    supabaseMock.rpc.mockResolvedValue({ data: [{ id: 'u-4', time_zone: 'Asia/Tokyo' }], error: null })
    handleAuthEvent('SIGNED_IN', session('u-4'))
    await vi.advanceTimersByTimeAsync(5)
    expect(reportMyTimeZone).toHaveBeenCalledWith('Asia/Tokyo')
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })
  it('writes nothing where the stored zone cannot be read (a database without the function, or a failed read)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    supabaseMock.from.mockReturnValue({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u-3' }, error: null }) }) }) })
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } })
    handleAuthEvent('SIGNED_IN', session('u-3'))
    await vi.advanceTimersByTimeAsync(5)
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'timed out' } })
    handleAuthEvent('SIGNED_IN', session('u-5'))
    await vi.advanceTimersByTimeAsync(5)
    expect(reportMyTimeZone).not.toHaveBeenCalled()
  })
})

describe('a stored sign-in that is refused before anybody was shown (an old session, then an invite link)', () => {
  it('leaves what a public page has asked for in place: emptying the cache here left it loading for ever', async () => {
    handleAuthEvent('SIGNED_OUT', null)
    queryClient.setQueryData(['invitationPreview', 'ABCD1234'], { trip_name: 'Alpine' })
    handleAuthEvent('SIGNED_OUT', null)
    expect(queryClient.getQueryData(['invitationPreview', 'ABCD1234'])).toEqual({ trip_name: 'Alpine' })
  })

  it('still empties it when somebody was signed in', () => {
    handleAuthEvent('SIGNED_IN', session('u-1'))
    queryClient.setQueryData(['trips'], [1])
    handleAuthEvent('SIGNED_OUT', null)
    expect(queryClient.getQueryData(['trips'])).toBeUndefined()
  })
})
