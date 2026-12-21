import { describe, it, expect, vi } from 'vitest'
import { sharedRead, JOIN_WINDOW_MS } from './sharedRead'

describe('sharedRead', () => {
  it('gives two callers that start together one read and one answer', async () => {
    const read = vi.fn(async () => ['row'])
    const [a, b] = await Promise.all([sharedRead('t:1', read), sharedRead('t:1', read)])
    expect(read).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })

  it('keeps different names apart', async () => {
    const read = vi.fn(async () => 1)
    await Promise.all([sharedRead('a', read), sharedRead('b', read)])
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('starts a new read once the first has finished (never hands out old rows)', async () => {
    const read = vi.fn(async () => 1)
    await sharedRead('x', read)
    await sharedRead('x', read)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('starts a new read when the running one began longer ago than the join window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-21T10:00:00Z'))
      const releases: Array<(v: number) => void> = []
      const slow = vi.fn(() => new Promise<number>((r) => { releases.push(r) }))
      const first = sharedRead('slow', slow)
      vi.setSystemTime(new Date(Date.parse('2026-12-21T10:00:00Z') + JOIN_WINDOW_MS + 1))
      const second = sharedRead('slow', slow)
      expect(slow).toHaveBeenCalledTimes(2)
      releases.forEach((r) => r(1))
      await Promise.all([first, second])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a failed read is passed on and forgotten', async () => {
    await expect(sharedRead('f', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    await expect(sharedRead('f', async () => 'ok')).resolves.toBe('ok')
  })
})
