// @vitest-environment happy-dom
/**
 * Realtime refresh rules (W3-D, FE-12): the first change refreshes at once, a burst is gathered into at most one refresh a second, a trip or roster change also
 * refreshes the dashboard list, and a connection that drops and comes back reads the whole trip again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'

type Handler = () => void
const channels: Array<{ name: string; handlers: Record<string, Handler>; status: ((s: string) => void) | null }> = []
vi.mock('../supabase', () => ({
  supabase: {
    channel: (name: string) => {
      const entry = { name, handlers: {} as Record<string, Handler>, status: null as ((s: string) => void) | null }
      channels.push(entry)
      const api = {
        on: (_t: string, cfg: { table: string }, cb: Handler) => { entry.handlers[cfg.table] = cb; return api },
        subscribe: (cb?: (s: string) => void) => { entry.status = cb ?? null; return api },
      }
      return api
    },
    removeChannel: vi.fn(async () => undefined),
  },
}))
vi.mock('./usePlanning', () => ({ questionPassesKey: (id: string) => ['trip', id, 'passes'], useQuestionPasses: () => ({ available: false }) }))
vi.mock('./useClaimResponses', () => ({ claimResponsesKey: (id: string) => ['trip', id, 'expenses', 'claimResponses'], useClaimResponses: () => ({ available: false }) }))

import { makeThrottledFlush, useTripRealtime } from './useTripRealtime'
import { moneyQueryKeys } from './refreshMoney'

beforeEach(() => { channels.length = 0; vi.useFakeTimers() })
afterEach(() => vi.useRealTimers())

describe('makeThrottledFlush', () => {
  it('flushes the first event at once, gathers the rest, and flushes them at most once per window', () => {
    const flush = vi.fn()
    const t = makeThrottledFlush(flush, 1000)
    t.push('expenses')
    expect(flush).toHaveBeenCalledTimes(1)
    expect(flush).toHaveBeenLastCalledWith(['expenses'])
    t.push('expense_splits'); t.push('expenses'); t.push('expense_line_items')
    expect(flush).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(999)
    expect(flush).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(flush).toHaveBeenCalledTimes(2)
    expect(flush).toHaveBeenLastCalledWith(['expense_splits', 'expenses', 'expense_line_items'])
  })

  it('a steady trickle still flushes every window (no postponing for ever)', () => {
    const flush = vi.fn()
    const t = makeThrottledFlush(flush, 1000)
    for (let i = 0; i < 10; i++) { t.push('trip_actions'); vi.advanceTimersByTime(400) }
    expect(flush.mock.calls.length).toBeGreaterThanOrEqual(4)
  })

  it('goes quiet when nothing more arrives, and the next event is a fresh leading flush', () => {
    const flush = vi.fn()
    const t = makeThrottledFlush(flush, 1000)
    t.push('a')
    vi.advanceTimersByTime(5000)
    expect(flush).toHaveBeenCalledTimes(1)
    t.push('b')
    expect(flush).toHaveBeenCalledTimes(2)
  })

  it('cancel drops what is waiting', () => {
    const flush = vi.fn()
    const t = makeThrottledFlush(flush, 1000)
    t.push('a'); t.push('b')
    t.cancel()
    vi.advanceTimersByTime(5000)
    expect(flush).toHaveBeenCalledTimes(1)
  })
})

describe('useTripRealtime', () => {
  const setup = () => {
    const qc = new QueryClient()
    const spy = vi.spyOn(qc, 'invalidateQueries')
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    renderHook(() => useTripRealtime('t1'), { wrapper })
    return { spy, main: channels.find((c) => c.name.startsWith('trip_realtime:t1#'))! }
  }
  const keys = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))

  it('refreshes the dashboard list when a trip or its roster changes, and not for other tables', () => {
    const { spy, main } = setup()
    main.handlers['trip_participants']()
    expect(keys(spy)).toEqual([JSON.stringify(['trip', 't1', 'participants']), JSON.stringify(['trips'])])
    spy.mockClear()
    vi.advanceTimersByTime(2000)
    main.handlers['bookings']()
    expect(keys(spy)).toEqual([JSON.stringify(['trip', 't1', 'bookings'])])
  })

  it('reads the whole trip again when the channel comes back after dropping, but not on the first connect', () => {
    const { spy, main } = setup()
    main.status!('SUBSCRIBED')
    expect(spy).not.toHaveBeenCalled()
    main.status!('CHANNEL_ERROR')
    main.status!('SUBSCRIBED')
    expect(keys(spy)).toEqual([JSON.stringify(['trip', 't1']), JSON.stringify(['trips'])])
    spy.mockClear()
    main.status!('SUBSCRIBED')
    expect(spy).not.toHaveBeenCalled()
  })

  // somebody else marks or confirms a payment: Money reads it with the expenses, so every money query is read again (review 168 B1)
  it.each(['settlements', 'settlement_carryovers'])('a change of %s reads all the money again', (table) => {
    const { spy, main } = setup()
    main.handlers[table]()
    for (const key of moneyQueryKeys('t1')) expect(keys(spy)).toContain(JSON.stringify(key))
  })
})
