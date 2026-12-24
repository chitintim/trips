// @vitest-environment happy-dom
/** Every way a sign-in ends, key by key: what stays in localStorage and sessionStorage, and for whom. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../offline/forget', () => ({ forgetSavedCopies: vi.fn(async () => {}) }))

import { forgetSavedCopies } from '../offline/forget'
import { claimDevice, DEVICE_OWNER_KEY, forgetAfterForcedSignOut } from './traces'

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
const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i)!).sort()

const ann = () => {
  const l = window.localStorage
  l.setItem('draft:ann:note', 'x')
  l.setItem('trips.kept-expense.ann.t.c1', 'x')
  l.setItem('trips.seen.ann.t', 'x')
  l.setItem('trips-chat-asking', 'x')
  l.setItem('trips:companion-dismissals:t', 'x')
  l.setItem('trips:avatar-refresh-hint-dismissed', '1')
  l.setItem('theme', 'dark')
  window.sessionStorage.setItem('retro-recap:t', 'x')
  window.sessionStorage.setItem('confirm-payment-token', 'x')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.clearAllMocks()
})

describe('a sign-in that ended by itself', () => {
  it('leaves what they were writing and takes the rest', async () => {
    claimDevice('ann')
    ann()
    await forgetAfterForcedSignOut({ ended: true })
    expect(keys(window.localStorage)).toEqual(['draft:ann:note', 'theme', DEVICE_OWNER_KEY, 'trips.kept-expense.ann.t.c1', 'trips:avatar-refresh-hint-dismissed'].sort())
    expect(keys(window.sessionStorage)).toEqual(['confirm-payment-token'])
    expect(forgetSavedCopies).toHaveBeenCalled()
  })
  it('a start that finds no sign-in does the same after somebody, and touches nothing for a visitor', async () => {
    window.localStorage.setItem('trips:pending-signup', '{}')
    window.localStorage.setItem('trips.seen.x', '1')
    await forgetAfterForcedSignOut({ ended: false })
    expect(keys(window.localStorage)).toEqual(['trips.seen.x', 'trips:pending-signup'])
    claimDevice('ann')
    await forgetAfterForcedSignOut({ ended: false })
    expect(keys(window.localStorage)).toEqual([DEVICE_OWNER_KEY, 'trips:pending-signup'].sort())
  })
})

describe('somebody else signing in without a sign-out in between', () => {
  it('takes the last person’s things, drafts too; their unsent expense stays under their id', () => {
    claimDevice('ann')
    ann()
    window.localStorage.setItem('draft:bo:note', 'bo')
    claimDevice('bo')
    expect(keys(window.localStorage)).toEqual(['draft:bo:note', 'theme', DEVICE_OWNER_KEY, 'trips.kept-expense.ann.t.c1', 'trips:avatar-refresh-hint-dismissed'].sort())
    expect(window.localStorage.getItem(DEVICE_OWNER_KEY)).toBe('bo')
    expect(forgetSavedCopies).toHaveBeenCalled()
  })
  it('the same person again keeps everything', () => {
    claimDevice('ann')
    ann()
    const before = keys(window.localStorage)
    claimDevice('ann')
    expect(keys(window.localStorage)).toEqual(before)
    expect(forgetSavedCopies).not.toHaveBeenCalled()
  })
  it('keeps a half-finished sign-up only for the address it was made for', () => {
    claimDevice('ann')
    window.localStorage.setItem('trips:pending-signup', JSON.stringify({ email: 'Bo@example.test' }))
    claimDevice('bo', 'bo@example.test')
    expect(window.localStorage.getItem('trips:pending-signup')).not.toBeNull()
    claimDevice('cy', 'cy@example.test')
    expect(window.localStorage.getItem('trips:pending-signup')).toBeNull()
  })
})
