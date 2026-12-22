// @vitest-environment happy-dom
/**
 * How many requests the trip page's data hooks make on first render, and how deep the waterfall is (W3-D, FE-3).
 *
 * The harness mounts the same data hooks TripDetail mounts (trip, people, expenses, settlements, questions, plan, to-dos) against a fake database that
 * counts every request (a table read counts once, an rpc counts once) and answers from small fixtures. It is a regression guard for the budget below,
 * not a model of the network: realtime, the chat availability and the Today widgets are outside it.
 *
 * Measured on these same fixtures at the start of W3-D: 20 requests and a waterfall 2 deep (the people read twice, the settlements twice, the questions twice plus the votes,
 * and a second wave of four reads for the receipt lines, claims, receipt link and option picks). After: 12 requests, one wave. BUDGET holds it there.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor } from '@testing-library/react'

type Req = { table: string; select: string; depth: number }
const requests: Req[] = []
const completed: number[] = []

const TRIP = 'trip-1'
const U1 = 'user-1'
const U2 = 'user-2'
const user = (id: string) => ({ id, full_name: `Person ${id}`, first_name: id, email: `${id}@example.invalid`, avatar_url: null, avatar_data: null })
const expenseRow = (id: string, extra: Record<string, unknown> = {}) => ({
  id, trip_id: TRIP, paid_by: U1, amount: 10, currency: 'GBP', description: id, created_at: '2026-11-01T10:00:00Z', ai_parsed: false, status: 'confirmed', option_id: null,
  payer: user(U1), splits: [{ id: `${id}-s1`, expense_id: id, user_id: U1, amount: 5, user: user(U1) }, { id: `${id}-s2`, expense_id: id, user_id: U2, amount: 5, user: user(U2) }],
  line_items: [], claims: [], allocation_links: [], option_selections: null,
  ...extra,
})
const FIXTURES: Record<string, unknown[]> = {
  trips: [{ id: TRIP, name: 'Trip', location: 'Somewhere', start_date: '2026-12-20', end_date: '2026-12-27', status: 'booking_details', created_by: U1, base_currency: 'GBP', confirmation_enabled: true, settlement_snapshot: null }],
  trip_participants: [
    { trip_id: TRIP, user_id: U1, role: 'organizer', active: true, confirmation_status: 'confirmed', user: user(U1) },
    { trip_id: TRIP, user_id: U2, role: 'participant', active: true, confirmation_status: 'pending', user: user(U2) },
  ],
  planning_sections: [{ id: 's1', trip_id: TRIP, title: 'Where', status: 'in_progress', order_index: 0, metadata: null, options: [{ id: 'o1', section_id: 's1', status: 'available', selections: [] }] }],
  option_votes: [],
  selections: [],
  question_passes: [],
  trip_actions: [],
  trip_checklists: [],
  expenses: [expenseRow('e1', { ai_parsed: true, status: 'unallocated', option_id: 'o1', line_items: [{ id: 'l1', expense_id: 'e1', line_number: 1 }], option_selections: { selections: [{ user_id: U2 }] } }), expenseRow('e2')],
  expense_line_items: [{ id: 'l1', expense_id: 'e1', line_number: 1 }],
  expense_item_claims: [],
  expense_allocation_links: [],
  expense_claim_responses: [],
  settlements: [],
  settlement_carryovers: [],
  trip_timeline_events: [],
  bookings: [],
}

function track(table: string, select: string) {
  const depth = 1 + Math.max(0, ...completed)
  requests.push({ table, select, depth })
  return depth
}

function builder(table: string) {
  let select = ''
  let single = false
  let head = false
  let started = false
  const run = (): Promise<{ data: unknown; error: null; count?: number }> => {
    if (!started) { started = true }
    const depth = track(table, select)
    return new Promise((resolve) => {
      setTimeout(() => {
        completed.push(depth)
        const rows = FIXTURES[table] ?? []
        if (head) resolve({ data: null, error: null, count: rows.length })
        else resolve({ data: single ? (rows[0] ?? null) : rows, error: null })
      }, 1)
    })
  }
  const proxy: unknown = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === 'then') {
        return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => run().then(res, rej)
      }
      return (...args: unknown[]) => {
        if (prop === 'select') { select = String(args[0] ?? ''); if ((args[1] as { head?: boolean } | undefined)?.head) head = true }
        if (prop === 'single' || prop === 'maybeSingle') single = true
        return proxy
      }
    },
  })
  return proxy
}

vi.mock('../supabase', () => ({
  supabase: {
    from: (table: string) => builder(table),
    rpc: () => { const d = track('rpc', ''); return new Promise((r) => setTimeout(() => { completed.push(d); r({ data: null, error: null }) }, 1)) },
    auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }) },
    channel: () => ({ on: () => ({}), subscribe: () => ({}) }),
    removeChannel: async () => undefined,
  },
}))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: U1 }, session: null, loading: false }) }))

import { renderHookWithProviders } from '../../test/renderWithProviders'
import { useTrip, useParticipants } from './useTrip'
import { useExpenses } from './useExpenses'
import { useSettlements } from './useSettlements'
import { useSections } from './usePlanning'
import { useTimeline } from './useTimeline'
import { useTodos } from './useTodos'

/** What TripDetail and the Today tab mount on first render, in one component. */
function useTripPageData() {
  const trip = useTrip(TRIP)
  const participants = useParticipants(TRIP)
  const expenses = useExpenses(TRIP)
  const settlements = useSettlements(TRIP)
  const sections = useSections(TRIP)
  const timeline = useTimeline(TRIP)
  const todos = useTodos(TRIP)
  return { trip, participants, expenses, settlements, sections, timeline, todos }
}

/** The ceiling this test holds the trip page to (requests issued by these hooks on first render). */
const BUDGET = { requests: 12, depth: 1 }

beforeEach(() => {
  requests.length = 0
  completed.length = 0
})

describe('trip page: first-render requests', () => {
  it('stays inside the request and waterfall budget', async () => {
    const { result } = renderHookWithProviders(() => useTripPageData())
    await waitFor(() => expect(result.current.todos.isLoading).toBe(false), { timeout: 3000 })
    await new Promise((r) => setTimeout(r, 30))
    const byTable: Record<string, number> = {}
    for (const r of requests) byTable[r.table] = (byTable[r.table] ?? 0) + 1
    const depth = Math.max(...requests.map((r) => r.depth))
    console.log(`[trip page requests] total=${requests.length} depth=${depth} ${JSON.stringify(byTable)}`)
    expect(requests.length).toBeLessThanOrEqual(BUDGET.requests)
    expect(depth).toBeLessThanOrEqual(BUDGET.depth)
  })

  it('reads the trip settlements and the people once each', async () => {
    const { result } = renderHookWithProviders(() => useTripPageData())
    await waitFor(() => expect(result.current.todos.isLoading).toBe(false), { timeout: 3000 })
    await new Promise((r) => setTimeout(r, 30))
    expect(requests.filter((r) => r.table === 'settlements')).toHaveLength(1)
    expect(requests.filter((r) => r.table === 'trip_participants')).toHaveLength(1)
    expect(requests.filter((r) => r.table === 'trips')).toHaveLength(1)
  })
})

describe('trip page: what the single reads return', () => {
  it('puts each expense\'s lines, claims, receipt link and option picks on it', async () => {
    const { result } = renderHookWithProviders(() => useTripPageData())
    await waitFor(() => expect(result.current.expenses.isSuccess).toBe(true), { timeout: 3000 })
    const list = result.current.expenses.data!.expenses
    const e1 = list.find((e) => e.id === 'e1')!
    expect(e1.line_items.map((l) => l.id)).toEqual(['l1'])
    expect(e1.expected_participants).toEqual([U2])
    expect(e1.allocation_link).toBeNull()
    expect(list.find((e) => e.id === 'e2')!.expected_participants).toEqual([])
    expect('allocation_links' in e1 || 'option_selections' in e1).toBe(false)
  })

  it('lists only the people still on the trip as participants', async () => {
    FIXTURES.trip_participants.push({ trip_id: TRIP, user_id: 'user-3', role: 'participant', active: false, confirmation_status: 'confirmed', user: user('user-3') })
    try {
      const { result } = renderHookWithProviders(() => useTripPageData())
      await waitFor(() => expect(result.current.participants.isSuccess).toBe(true), { timeout: 3000 })
      expect(result.current.participants.data!.map((p) => p.user_id)).toEqual([U1, U2])
    } finally {
      FIXTURES.trip_participants.pop()
    }
  })
})
