import { describe, it, expect, vi } from 'vitest'
import { createSubmitGuard } from './submitGuard'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((r) => (resolve = r))
  return { promise, resolve }
}

describe('createSubmitGuard', () => {
  it('a double click (two calls in the same tick) runs the save once', async () => {
    const guard = createSubmitGuard()
    const gate = deferred()
    const save = vi.fn(async () => {
      await gate.promise
      return 'saved'
    })
    const first = guard.run(save)
    const second = guard.run(save) // the second click, before anything has re-rendered
    expect(guard.busy).toBe(true)
    gate.resolve()
    expect(await first).toEqual({ ran: true, value: 'saved' })
    expect(await second).toEqual({ ran: false })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('three taps in a row are still one save', async () => {
    const guard = createSubmitGuard()
    const gate = deferred()
    const save = vi.fn(() => gate.promise)
    const results = [guard.run(save), guard.run(save), guard.run(save)]
    gate.resolve()
    expect((await Promise.all(results)).map((r) => r.ran)).toEqual([true, false, false])
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('once the save has finished a later save is allowed (a deliberate second expense)', async () => {
    const guard = createSubmitGuard()
    const save = vi.fn(async () => 1)
    await guard.run(save)
    await guard.run(save)
    expect(save).toHaveBeenCalledTimes(2)
    expect(guard.busy).toBe(false)
  })

  it('a save that fails releases the guard so the person can retry', async () => {
    const guard = createSubmitGuard()
    await expect(guard.run(async () => { throw new Error('offline') })).rejects.toThrow('offline')
    expect(guard.busy).toBe(false)
    expect(await guard.run(async () => 'ok')).toEqual({ ran: true, value: 'ok' })
  })
})
