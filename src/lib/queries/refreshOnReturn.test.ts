// @vitest-environment happy-dom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BROADCAST_DEBOUNCE_MS, installRefreshOnReturn, MIN_AWAY_MS, shouldRefreshOnReturn } from './refreshOnReturn'

class FakeChannel {
  static all: FakeChannel[] = []
  onmessage: ((e: unknown) => void) | null = null
  closed = false
  constructor(public name: string) { FakeChannel.all.push(this) }
  postMessage(data: unknown) { FakeChannel.all.filter((c) => c !== this && !c.closed).forEach((c) => c.onmessage?.({ data })) }
  close() { this.closed = true }
}

function setVisibility(state: 'hidden' | 'visible') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

let clock = 0
beforeEach(() => { clock = 1_000; FakeChannel.all = []; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => { vi.useRealTimers(); setVisibility('visible') })

function setup() {
  const qc = new QueryClient()
  const spy = vi.spyOn(qc, 'invalidateQueries')
  const off = installRefreshOnReturn(qc, { now: () => clock, channelCtor: FakeChannel as unknown as typeof BroadcastChannel })
  return { qc, spy, off }
}

describe('shouldRefreshOnReturn', () => {
  it('only after being away long enough', () => {
    expect(shouldRefreshOnReturn(MIN_AWAY_MS - 1)).toBe(false)
    expect(shouldRefreshOnReturn(MIN_AWAY_MS)).toBe(true)
  })
})

describe('coming back', () => {
  it('refetches what is on screen after a long absence (phone back from the background)', () => {
    const { spy, off } = setup()
    setVisibility('hidden')
    clock += 60_000
    setVisibility('visible')
    expect(spy).toHaveBeenCalledWith({ refetchType: 'active' })
    off()
  })
  it('does not refetch for a quick glance away', () => {
    const { spy, off } = setup()
    setVisibility('hidden')
    clock += 3_000
    setVisibility('visible')
    expect(spy).not.toHaveBeenCalled()
    off()
  })
  it('clicking back into a window that lost focus (two windows side by side) counts too', () => {
    const { spy, off } = setup()
    window.dispatchEvent(new Event('blur'))
    clock += 120_000
    window.dispatchEvent(new Event('focus'))
    expect(spy).toHaveBeenCalledTimes(1)
    off()
  })
  it('refetches when the connection returns, and a page restored from the back/forward cache', () => {
    const { spy, off } = setup()
    window.dispatchEvent(new Event('online'))
    expect(spy).toHaveBeenCalledTimes(1)
    const ev = new Event('pageshow') as Event & { persisted: boolean }
    ev.persisted = true
    window.dispatchEvent(ev)
    expect(spy).toHaveBeenCalledTimes(2)
    off()
  })
  it('leaves a screen alone while a save is in flight', async () => {
    const { qc, spy, off } = setup()
    const m = qc.getMutationCache().build(qc, { mutationFn: () => new Promise(() => {}) })
    void m.execute(undefined).catch(() => {})
    window.dispatchEvent(new Event('online'))
    expect(spy).not.toHaveBeenCalled()
    off()
  })
  it('stops listening once removed', () => {
    const { spy, off } = setup()
    off()
    window.dispatchEvent(new Event('online'))
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('two tabs', () => {
  it('a save in one tab makes the other refetch (once, debounced)', async () => {
    const a = setup()
    const b = setup()
    const m = a.qc.getMutationCache().build(a.qc, { mutationFn: async () => 'ok' })
    await m.execute(undefined)
    expect(b.spy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(BROADCAST_DEBOUNCE_MS + 1)
    expect(b.spy).toHaveBeenCalledTimes(1)
    expect(a.spy).not.toHaveBeenCalled()
    a.off(); b.off()
  })
  it('a failed save tells nobody', async () => {
    const a = setup()
    const b = setup()
    const m = a.qc.getMutationCache().build(a.qc, { mutationFn: async () => { throw new Error('x') } })
    await m.execute(undefined).catch(() => {})
    vi.advanceTimersByTime(BROADCAST_DEBOUNCE_MS + 1)
    expect(b.spy).not.toHaveBeenCalled()
    a.off(); b.off()
  })
})
