// The UI clock. A screen that decides "overdue", "today", "closed" or "next up" from `new Date()` inside a memo keeps yesterday's answer when the app
// is left open overnight (nothing re-renders at midnight) or when a phone wakes from sleep. These hooks give every such screen one shared clock that
// moves on its own: every 60 seconds, when the tab becomes visible or the window regains focus, and at LOCAL midnight. One timer set serves
// every subscriber, and it is stopped when the last one unmounts. Front end only (React); the pure helpers it feeds are mirrored to the edge, this is not.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { tripToday, todayLocal, type TripZoneSource } from './tripToday'
import { todayInZone } from './zones'

export const TICK_MS = 60_000

/** What the clock needs from its surroundings; the tests replace all of it. */
export interface ClockEnv {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
  /** Call `fn` whenever the page becomes visible or the window regains focus; returns the way to stop. */
  onWake: (fn: () => void) => () => void
}

export interface Clock {
  subscribe: (onChange: () => void) => () => void
  getSnapshot: () => number
}

function browserEnv(): ClockEnv {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
    setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
    clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
    onWake: (fn) => {
      if (typeof document === 'undefined' || typeof window === 'undefined') return () => {}
      const onVisible = () => { if (document.visibilityState === 'visible') fn() }
      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener('focus', fn)
      return () => {
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener('focus', fn)
      }
    },
  }
}

/** Milliseconds from `nowMs` to one second past the next LOCAL midnight (the device calendar rolls over there). */
export function msUntilLocalMidnight(nowMs: number): number {
  const d = new Date(nowMs)
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 1)
  return Math.max(1000, next.getTime() - nowMs)
}

/** A clock whose snapshot is the time of its last tick, in epoch milliseconds. Exported for tests; the app uses the shared one behind the hooks. */
export function createClock(env: ClockEnv = browserEnv()): Clock {
  let snapshot = env.now()
  const subs = new Set<() => void>()
  let interval: unknown = null
  let midnight: unknown = null
  let stopWake: (() => void) | null = null

  const refresh = () => {
    const t = env.now()
    if (t !== snapshot) {
      snapshot = t
      for (const fn of [...subs]) fn()
    }
  }
  const scheduleMidnight = () => {
    midnight = env.setTimeout(() => { refresh(); scheduleMidnight() }, msUntilLocalMidnight(env.now()))
  }
  const start = () => {
    refresh()
    interval = env.setInterval(refresh, TICK_MS)
    scheduleMidnight()
    stopWake = env.onWake(refresh)
  }
  const stop = () => {
    if (interval !== null) env.clearInterval(interval)
    if (midnight !== null) env.clearTimeout(midnight)
    stopWake?.()
    interval = null
    midnight = null
    stopWake = null
  }

  return {
    subscribe(onChange) {
      subs.add(onChange)
      if (subs.size === 1) start()
      return () => {
        subs.delete(onChange)
        if (subs.size === 0) stop()
      }
    },
    getSnapshot: () => snapshot,
  }
}

const sharedClock = createClock()

/** The current time, as a Date that changes at most once a minute (and at midnight and on wake). Re-renders the component when it does. */
export function useNow(): Date {
  const t = useSyncExternalStore(sharedClock.subscribe, sharedClock.getSnapshot, sharedClock.getSnapshot)
  return useMemo(() => new Date(t), [t])
}

/**
 * For work that depends on the clock in coarse steps (a day rolling over, a deadline passing): `keyAt(now)` turns the time into a short string and
 * the component re-renders only when that string changes, never just because a minute went by. Put the returned value in the memo's dependencies.
 * `keyAt` must be stable (useCallback) and cheap.
 */
export function useClockKey(keyAt: (nowMs: number) => string): string {
  const getSnapshot = useCallback(() => keyAt(sharedClock.getSnapshot()), [keyAt])
  return useSyncExternalStore(sharedClock.subscribe, getSnapshot, getSnapshot)
}

/** Today on the TRIP's calendar (YYYY-MM-DD). Re-renders only when that date changes, not every minute. */
export function useTripToday(trip: TripZoneSource | null | undefined): string {
  const zone = trip?.time_zone ?? null
  const getSnapshot = useCallback(() => tripToday({ time_zone: zone }, sharedClock.getSnapshot()), [zone])
  return useSyncExternalStore(sharedClock.subscribe, getSnapshot, getSnapshot)
}

/** Today on the calendar of a named zone (YYYY-MM-DD); re-renders only when that date changes. */
export function useTodayInZone(tz: string): string {
  const getSnapshot = useCallback(() => todayInZone(sharedClock.getSnapshot(), tz), [tz])
  return useSyncExternalStore(sharedClock.subscribe, getSnapshot, getSnapshot)
}

/** Today on the DEVICE's calendar (for form defaults); re-renders only when that date changes. */
export function useTodayLocal(): string {
  const getSnapshot = useCallback(() => todayLocal(new Date(sharedClock.getSnapshot())), [])
  return useSyncExternalStore(sharedClock.subscribe, getSnapshot, getSnapshot)
}
