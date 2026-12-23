// @vitest-environment happy-dom
/** Signed in without signal: what the store shows when the client has no session to give. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getSession = vi.hoisted(() => vi.fn())
const listener = vi.hoisted(() => ({ fn: null as null | ((e: string, s: unknown) => void) }))
vi.mock('../supabase', () => ({
  supabase: {
    auth: {
      getSession,
      onAuthStateChange: (fn: (e: string, s: unknown) => void) => {
        listener.fn = fn
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
      stopAutoRefresh: vi.fn(),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: new Error('offline') }) }) }) }),
  },
}))

import { authStore, beginSignOut, DEVICE_AFTER_MS, __resetAuthStoreForTests } from './authStore'
import { sessionStorageKey } from './storedSession'
import { readSignedOutNotice } from './signOutNotice'
import { guardAnonymousRequests } from './guardAnonymous'

/** happy-dom under Node 24 has no working Storage of its own. */
function memoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, String(v)),
    removeItem: (k) => void data.delete(k),
    clear: () => data.clear(),
    key: (i) => [...data.keys()][i] ?? null,
    get length() { return data.size },
  }
}
Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true })
Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true })
const localStorage = window.localStorage
const sessionStorage = window.sessionStorage

const user = { id: 'u1', updated_at: 'x' }
const stored = () => localStorage.setItem(sessionStorageKey(), JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: 1, user }))
const retryable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', __isAuthError: true })
const onLine = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)

beforeEach(() => {
  __resetAuthStoreForTests()
  localStorage.clear()
  sessionStorage.clear()
  getSession.mockReset().mockReturnValue(new Promise(() => {}))
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the stored person without a session', () => {
  it('is shown at once when the phone is offline', () => {
    onLine(false)
    stored()
    authStore.start()
    expect(authStore.getSnapshot()).toEqual({ user, session: null, loading: false })
  })

  it('is shown after 3 seconds when nothing answers', () => {
    stored()
    authStore.start()
    vi.advanceTimersByTime(DEVICE_AFTER_MS - 1)
    expect(authStore.getSnapshot().loading).toBe(true)
    vi.advanceTimersByTime(1)
    expect(authStore.getSnapshot().user).toEqual(user)
  })

  it('is shown when the renewal failed for the network, and kept by the empty first event', async () => {
    stored()
    getSession.mockResolvedValue({ data: { session: null }, error: retryable })
    authStore.start()
    await vi.advanceTimersByTimeAsync(0)
    listener.fn!('INITIAL_SESSION', null)
    expect(authStore.getSnapshot().user).toEqual(user)
  })

  it('is not shown when nothing is stored or it cannot be read (the client removes a refused one)', async () => {
    onLine(false)
    localStorage.setItem(sessionStorageKey(), '{not json')
    getSession.mockResolvedValue({ data: { session: null }, error: retryable })
    authStore.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(authStore.getSnapshot()).toEqual({ user: null, session: null, loading: false })
  })

  it('goes to sign-in with "Your sign-in has ended" when the server later refuses it', () => {
    onLine(false)
    stored()
    authStore.start()
    localStorage.clear()
    listener.fn!('SIGNED_OUT', null)
    expect(authStore.getSnapshot().user).toBeNull()
    expect(readSignedOutNotice()).toBe('ended')
  })

  it('a sign-out the person asked for does not say the sign-in ended', () => {
    onLine(false)
    stored()
    authStore.start()
    beginSignOut()
    listener.fn!('SIGNED_OUT', null)
    expect(authStore.getSnapshot().user).toBeNull()
    expect(readSignedOutNotice()).toBeNull()
  })
})

describe('a request that would go without the person\'s token', () => {
  const next = vi.fn(async () => new Response('[]'))
  const guarded = guardAnonymousRequests('anon', next as unknown as typeof fetch)
  const ask = (path: string, token: string) => guarded(`https://x.invalid${path}`, { headers: { Authorization: `Bearer ${token}` } })

  it('fails like no connection while a sign-in is stored, so that "nothing" never reads as an empty trip', async () => {
    stored()
    await expect(ask('/rest/v1/trips', 'anon')).rejects.toThrow('Failed to fetch')
    await ask('/rest/v1/trips', 'theirs')
    await ask('/auth/v1/token', 'anon')
    expect(next).toHaveBeenCalledTimes(2)
  })
  it('goes through when nobody is signed in', async () => {
    next.mockClear()
    await ask('/rest/v1/rpc/preview', 'anon')
    expect(next).toHaveBeenCalledOnce()
  })
})
