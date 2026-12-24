// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { AFTER_MS, aheadOfNeed, fetchingAhead } from './aheadOfNeed'

describe('a fetch ahead of need', () => {
  it('is marked while it runs and a moment after, each one of several, and never rejects', async () => {
    vi.useFakeTimers()
    let finish = () => {}
    const slow = aheadOfNeed(() => new Promise<void>((r) => (finish = r)))
    const failed = aheadOfNeed(() => Promise.reject(new Error('gone')))
    await expect(failed).resolves.toBeUndefined()
    vi.advanceTimersByTime(AFTER_MS)
    expect(fetchingAhead()).toBe(true)
    finish()
    await slow
    expect(fetchingAhead()).toBe(true)
    vi.advanceTimersByTime(AFTER_MS)
    expect(fetchingAhead()).toBe(false)
    vi.useRealTimers()
  })
})
