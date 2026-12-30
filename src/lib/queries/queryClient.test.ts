import { afterEach, describe, expect, it, vi } from 'vitest'
import { queryClient } from './queryClient'

// In Node TanStack Query takes itself to be on a server, where nothing is ever dropped: a `window` before it loads makes it a phone.
vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window = globalThis
})

afterEach(() => {
  queryClient.clear()
  vi.useRealTimers()
})

describe('what was fetched for a trip stays while the app is open (review 143 item 10)', () => {
  // With no signal there is nothing to fetch it again from: a tab left for more than five minutes must still have its data.
  it.each([
    ['trip', 't1', 'expenses'],
    ['trip', 't1', 'participants', 'all'],
    ['trips'],
    ['currentUser', 'u1'],
  ])('keeps %s %s after a quiet hour with nothing on screen reading it', (...key) => {
    vi.useFakeTimers()
    queryClient.setQueryData(key, ['kept'])
    vi.advanceTimersByTime(60 * 60_000)
    expect(queryClient.getQueryData(key)).toEqual(['kept'])
  })

  it('still lets go of everything else', () => {
    vi.useFakeTimers()
    queryClient.setQueryData(['adminHealth'], ['old'])
    vi.advanceTimersByTime(60 * 60_000)
    expect(queryClient.getQueryData(['adminHealth'])).toBeUndefined()
  })
})
