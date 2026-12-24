import { describe, it, expect, vi, beforeEach } from 'vitest'

const signOutMock = vi.hoisted(() => vi.fn())
vi.mock('./supabase', () => ({ supabase: { auth: { signOut: signOutMock, stopAutoRefresh: vi.fn() } } }))

import { queryClient } from './queries/queryClient'
import { KEPT_FILES_CACHE } from './offline/savedCopy'
import { sessionStorageKey } from './auth/storedSession'
import { clearLocalTraces, removeKeysWithPrefix, signOutAndLeave, KEEP_ON_SIGN_OUT, LOCAL_STORAGE_PREFIXES, SESSION_STORAGE_PREFIXES, SHARE_TARGET_CACHE } from './signOut'
import { resetQueryCacheOnAuthChange } from '../hooks/useAuth'

function fakeStore(initial: Record<string, string>) {
  const data = { ...initial }
  return {
    data,
    get length() {
      return Object.keys(data).length
    },
    key: (i: number) => Object.keys(data)[i] ?? null,
    removeItem: (k: string) => void delete data[k],
  }
}

describe('removeKeysWithPrefix', () => {
  it('removes only matching keys, including the ones that appear while walking the list', () => {
    const s = fakeStore({ 'trips:pending-signup': '1', 'trips-chat-undone': '[]', 'proposal-applied:p1': '[]', 'sb-auth-token': 'keep', theme: 'dark' })
    expect(removeKeysWithPrefix(s, LOCAL_STORAGE_PREFIXES)).toBe(3)
    expect(Object.keys(s.data).sort()).toEqual(['sb-auth-token', 'theme'])
  })
  it('clears drafts and tokens from session storage', () => {
    const s = fakeStore({ 'draft:expense': '{}', 'confirm-payment-token': 't', 'confirm-payment-answer': 'yes', 'receipt-claim-token': 'r', 'retro-recap:t1': 'x', 'app-update-reload-attempt': '1' })
    removeKeysWithPrefix(s, SESSION_STORAGE_PREFIXES)
    expect(Object.keys(s.data)).toEqual(['app-update-reload-attempt'])
  })
  it('a missing or throwing store is fine', () => {
    expect(removeKeysWithPrefix(null, ['x'])).toBe(0)
    const bad = { length: 1, key: () => { throw new Error('blocked') }, removeItem: () => undefined }
    expect(removeKeysWithPrefix(bad, ['x'])).toBe(0)
  })
})

describe('what sign-out keeps and wipes (key by key)', () => {
  it('keeps the pure device markers and wipes everything that is a person\'s own', async () => {
    const local = fakeStore({
      'trips:avatar-refresh-hint-dismissed': '1',
      'trips:pending-signup': '{"firstName":"A"}',
      'trips:companion-dismissals:t1': '[]',
      'trips.today.dismissed.t1.card': '1',
      'trips-chat-undone': '[]',
      'proposal-applied:p1': '[]',
    })
    const session = fakeStore({ 'trips.announcements.session-dismissed': '[]', 'trips.landing.redirect-prompted': '1', 'draft:x': '{}' })
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session, location: { replace: vi.fn() } })
    vi.stubGlobal('caches', { delete: async () => true })
    await clearLocalTraces()
    expect(Object.keys(local.data)).toEqual(['trips:avatar-refresh-hint-dismissed'])
    expect(Object.keys(session.data)).toEqual([])
    expect([...KEEP_ON_SIGN_OUT]).toEqual(['trips:avatar-refresh-hint-dismissed'])
  })
})

describe('signOutAndLeave', () => {
  const local = fakeStore({ 'trips:pending-signup': '1', other: 'x' })
  const session = fakeStore({ 'draft:a': '1' })
  const deleted: string[] = []
  const replace = vi.fn()

  beforeEach(() => {
    local.data['trips:pending-signup'] = '1'
    session.data['draft:a'] = '1'
    deleted.length = 0
    replace.mockReset()
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session, location: { replace } })
    vi.stubGlobal('caches', { delete: async (n: string) => (deleted.push(n), true) })
    queryClient.setQueryData(['trips'], [{ id: 'x' }])
    signOutMock.mockResolvedValue({ error: null })
  })

  it('empties the query cache, local traces and the share cache, signs out, then replaces the page with login', async () => {
    const result = await signOutAndLeave()
    expect(result.error).toBeNull()
    expect(queryClient.getQueryData(['trips'])).toBeUndefined()
    expect(local.data).toEqual({ other: 'x' })
    expect(session.data).toEqual({})
    // the kept files again once the sign-in is off the device: another tab could have written in between
    expect(deleted).toEqual([SHARE_TARGET_CACHE, KEPT_FILES_CACHE, KEPT_FILES_CACHE])
    expect(signOutMock).toHaveBeenCalledOnce()
    expect(replace).toHaveBeenCalledWith('/login')
  })

  it('an already-ended session still counts as signed out', async () => {
    signOutMock.mockResolvedValue({ error: { message: 'Auth session missing!' } } as never)
    expect((await signOutAndLeave()).error).toBeNull()
    expect(replace).toHaveBeenCalledWith('/login')
  })

  it('a real failure stays on the page and reports it (local traces are already cleared)', async () => {
    signOutMock.mockResolvedValue({ error: { message: 'network down' } } as never)
    const result = await signOutAndLeave()
    expect(result.error).not.toBeNull()
    expect(replace).not.toHaveBeenCalled()
  })

  it('without signal (supabase keeps the stored session) takes the sign-in off the phone itself', async () => {
    const stored: Record<string, string> = { [sessionStorageKey()]: '{}', [`${sessionStorageKey()}-code-verifier`]: 'x' }
    const notes: Record<string, string> = {}
    const local = fakeStore(stored)
    vi.stubGlobal('window', {
      localStorage: local,
      sessionStorage: { ...fakeStore({}), setItem: (k: string, v: string) => void (notes[k] = v) },
      location: { replace },
    })
    signOutMock.mockResolvedValue({ error: Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', __isAuthError: true, status: 0 }) } as never)
    expect((await signOutAndLeave()).error).toBeNull()
    expect(local.data).toEqual({})
    expect(Object.values(notes)).toContain('here')
    expect(replace).toHaveBeenCalledWith('/login')
  })

  it('with signal keeps the app’s own files, so that the sign-in page still opens with no signal', async () => {
    const names = ['trips-app-abc', 'trips-kept-files-v1']
    vi.stubGlobal('caches', { keys: async () => names, delete: async (n: string) => (deleted.push(n), true) })
    signOutMock.mockResolvedValue({ error: null } as never)
    expect((await signOutAndLeave()).error).toBeNull()
    expect(deleted).toContain('trips-kept-files-v1')
    expect(deleted).not.toContain('trips-app-abc')
  })

  it('clearLocalTraces survives a missing Cache Storage', async () => {
    vi.stubGlobal('caches', undefined)
    await expect(clearLocalTraces()).resolves.toBeUndefined()
  })
})

describe('query cache follows the signed-in person', () => {
  beforeEach(() => {
    resetQueryCacheOnAuthChange('SIGNED_OUT', null)
    queryClient.setQueryData(['trips'], [1])
  })
  it('is emptied on SIGNED_OUT', () => {
    resetQueryCacheOnAuthChange('SIGNED_IN', 'u1')
    queryClient.setQueryData(['trips'], [1])
    resetQueryCacheOnAuthChange('SIGNED_OUT', null)
    expect(queryClient.getQueryData(['trips'])).toBeUndefined()
  })
  it('is emptied when a different person signs in on the same tab, but not on a token refresh', () => {
    resetQueryCacheOnAuthChange('SIGNED_IN', 'u1')
    queryClient.setQueryData(['trips'], [1])
    resetQueryCacheOnAuthChange('TOKEN_REFRESHED', 'u1')
    expect(queryClient.getQueryData(['trips'])).toEqual([1])
    resetQueryCacheOnAuthChange('SIGNED_IN', 'u2')
    expect(queryClient.getQueryData(['trips'])).toBeUndefined()
  })
})
