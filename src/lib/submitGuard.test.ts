import { describe, expect, it } from 'vitest'
import { createSubmitGuard, newClientId } from './submitGuard'

describe('createSubmitGuard', () => {
  it('ignores a second call made while the first is running', async () => {
    const g = createSubmitGuard()
    let release!: () => void
    let runs = 0
    const first = g.run(() => new Promise<void>((res) => { runs++; release = res }))
    expect(g.busy).toBe(true)
    const second = await g.run(async () => { runs++ })
    expect(second).toEqual({ ran: false })
    release()
    expect(await first).toEqual({ ran: true, value: undefined })
    expect(runs).toBe(1)
    expect(g.busy).toBe(false)
  })

  it('lets a later call run after the first finished', async () => {
    const g = createSubmitGuard()
    await g.run(async () => 1)
    expect(await g.run(async () => 2)).toEqual({ ran: true, value: 2 })
  })

  it('releases the flag when the save throws, so the person can try again', async () => {
    const g = createSubmitGuard()
    await expect(g.run(async () => { throw new Error('offline') })).rejects.toThrow('offline')
    expect(g.busy).toBe(false)
    expect(await g.run(async () => 'ok')).toEqual({ ran: true, value: 'ok' })
  })
})

describe('newClientId', () => {
  it('gives a version 4 uuid, a different one each time', () => {
    const a = newClientId(), b = newClientId()
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(a).not.toBe(b)
  })
})
