// The shared UI clock, driven with a fake environment (no React, no real timers): it must tick every minute, on wake, and at local midnight,
// start its timers only while someone listens, and stop them when the last listener leaves.
import { describe, expect, it } from 'vitest'
import { TICK_MS, createClock, msUntilLocalMidnight, type ClockEnv } from './useNow'

function fakeEnv(startMs: number) {
  let now = startMs
  let nextId = 1
  const timeouts = new Map<number, { at: number; fn: () => void }>()
  const intervals = new Map<number, { every: number; next: number; fn: () => void }>()
  const wakers = new Set<() => void>()
  const env: ClockEnv = {
    now: () => now,
    setTimeout: (fn, ms) => { const id = nextId++; timeouts.set(id, { at: now + ms, fn }); return id },
    clearTimeout: (id) => { timeouts.delete(id as number) },
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { every: ms, next: now + ms, fn }); return id },
    clearInterval: (id) => { intervals.delete(id as number) },
    onWake: (fn) => { wakers.add(fn); return () => { wakers.delete(fn) } },
  }
  return {
    env,
    /** move the clock forward, firing whatever is due, in time order */
    advance(ms: number) {
      const end = now + ms
      for (;;) {
        const due = [
          ...[...timeouts.entries()].map(([id, t]) => ({ at: t.at, run: () => { timeouts.delete(id); t.fn() } })),
          ...[...intervals.entries()].map(([, i]) => ({ at: i.next, run: () => { i.next += i.every; i.fn() } })),
        ].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)
        if (!due.length) break
        now = due[0].at
        due[0].run()
      }
      now = end
    },
    wake() { for (const w of [...wakers]) w() },
    set(ms: number) { now = ms },
    live: () => ({ timeouts: timeouts.size, intervals: intervals.size, wakers: wakers.size }),
  }
}

describe('the shared UI clock', () => {
  it('does nothing while nobody listens, starts on the first listener and stops on the last', () => {
    const f = fakeEnv(new Date(2026, 11, 21, 12, 0, 0).getTime())
    const clock = createClock(f.env)
    expect(f.live()).toEqual({ timeouts: 0, intervals: 0, wakers: 0 })
    const off1 = clock.subscribe(() => {})
    const off2 = clock.subscribe(() => {})
    expect(f.live()).toEqual({ timeouts: 1, intervals: 1, wakers: 1 })
    off1()
    expect(f.live()).toEqual({ timeouts: 1, intervals: 1, wakers: 1 })
    off2()
    expect(f.live()).toEqual({ timeouts: 0, intervals: 0, wakers: 0 })
  })

  it('ticks every minute and tells listeners', () => {
    const start = new Date(2026, 11, 21, 12, 0, 0).getTime()
    const f = fakeEnv(start)
    const clock = createClock(f.env)
    let calls = 0
    clock.subscribe(() => { calls++ })
    f.advance(TICK_MS)
    expect(calls).toBe(1)
    expect(clock.getSnapshot()).toBe(start + TICK_MS)
    f.advance(3 * TICK_MS)
    expect(calls).toBe(4)
  })

  it('catches up when the app wakes (a phone that slept for hours)', () => {
    const start = new Date(2026, 11, 21, 12, 0, 0).getTime()
    const f = fakeEnv(start)
    const clock = createClock(f.env)
    let calls = 0
    clock.subscribe(() => { calls++ })
    f.set(start + 9 * 3600_000)
    expect(clock.getSnapshot()).toBe(start) // nothing fired yet while asleep
    f.wake()
    expect(calls).toBe(1)
    expect(clock.getSnapshot()).toBe(start + 9 * 3600_000)
  })

  it('rolls the day over at local midnight, not a minute later', () => {
    const f = fakeEnv(new Date(2026, 11, 21, 23, 59, 30).getTime())
    const clock = createClock(f.env)
    const seen: number[] = []
    clock.subscribe(() => seen.push(clock.getSnapshot()))
    f.advance(31_000) // to 00:00:01
    const last = new Date(seen[seen.length - 1])
    expect([last.getFullYear(), last.getMonth(), last.getDate()]).toEqual([2026, 11, 22])
    expect(last.getHours()).toBe(0)
  })

  it('keeps rolling over on later nights', () => {
    const f = fakeEnv(new Date(2026, 11, 21, 23, 0, 0).getTime())
    const clock = createClock(f.env)
    clock.subscribe(() => {})
    f.advance(24 * 3600_000 * 3)
    const d = new Date(clock.getSnapshot())
    expect(d.getDate()).toBe(24)
  })

  it('msUntilLocalMidnight is the time to one second past the next local midnight, across clock changes', () => {
    expect(msUntilLocalMidnight(new Date(2026, 11, 21, 23, 59, 0).getTime())).toBe(61_000)
    expect(msUntilLocalMidnight(new Date(2026, 11, 21, 0, 0, 0).getTime())).toBeGreaterThan(23 * 3600_000)
    // never zero or negative, whatever zone the machine is in
    for (const m of [new Date(2026, 2, 29, 0, 30).getTime(), new Date(2026, 9, 25, 0, 30).getTime(), new Date(2026, 2, 8, 12).getTime()]) {
      const ms = msUntilLocalMidnight(m)
      expect(ms).toBeGreaterThanOrEqual(1000)
      expect(ms).toBeLessThanOrEqual(25 * 3600_000 + 1000)
    }
  })
})
