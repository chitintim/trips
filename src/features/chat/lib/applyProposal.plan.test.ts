/**
 * applyAction on the plan (everything but expenses): an approved suggestion changes ONLY rows of the trip it was made for, checks that a row really
 * changed (a stale or invented id used to report "done" with nothing written), and a time turns an all-day event into a timed one.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

interface Call {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete'
  values?: unknown
  selectCols?: string
  filters: Array<[string, unknown]>
}
const log: Call[] = []
let handler: (call: Call) => { data: unknown; error: { message: string } | null }

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc: () => Promise.reject(new Error('no rpc here')),
    from: (table: string) => {
      const call: Call = { table, op: 'select', filters: [] }
      const done = () => {
        log.push(call)
        return handler(call)
      }
      const api: Record<string, unknown> = {
        select: (cols: string) => ((call.selectCols = cols), api),
        insert: (values: unknown) => ((call.op = 'insert'), (call.values = values), api),
        update: (values: unknown) => ((call.op = 'update'), (call.values = values), api),
        delete: () => ((call.op = 'delete'), api),
        eq: (col: string, value: unknown) => (call.filters.push([col, value]), api),
        maybeSingle: () => Promise.resolve(done()),
        single: () => Promise.resolve(done()),
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(done()).then(resolve, reject),
      }
      return api
    },
  },
}))

import { applyAction, ITEM_GONE_MESSAGE } from './applyProposal'
import type { ProposedAction } from '../../../shared/contracts/aiProposal'

const TRIP = '11111111-1111-4111-8111-111111111111'
const EVENT = '22222222-2222-4222-8222-222222222222'
const OPTION = '33333333-3333-4333-8333-333333333333'
const SECTION = '44444444-4444-4444-8444-444444444444'
const ctx = { tripId: TRIP, userId: 'alice', baseCurrency: 'GBP' }
const act = (a: Record<string, unknown>) => ({ idempotency_key: 'k1', ...a }) as unknown as ProposedAction
const writes = () => log.filter((c) => c.op !== 'select')
const has = (c: Call, col: string, value: unknown) => c.filters.some(([k, v]) => k === col && v === value)

beforeEach(() => {
  log.length = 0
  handler = (call) => (call.op === 'select' ? { data: { id: 'x', metadata: null }, error: null } : { data: [{ id: 'x' }], error: null })
})

describe('update_event', () => {
  it('a start time makes it a timed event, and only this trip\'s row is touched', async () => {
    await applyAction(act({ type: 'update_event', event_id: EVENT, start_time: '19:00' }), ctx)
    const [w] = writes()
    expect(w.table).toBe('trip_timeline_events')
    expect(w.values).toMatchObject({ start_time: '19:00', all_day: false })
    expect(has(w, 'id', EVENT) && has(w, 'trip_id', TRIP)).toBe(true)
    expect(w.selectCols).toBe('id')
  })

  it('"19:00:00" is stored as 19:00', async () => {
    await applyAction(act({ type: 'update_event', event_id: EVENT, start_time: '19:00:00', end_time: '21:30:00' }), ctx)
    expect(writes()[0].values).toMatchObject({ start_time: '19:00', end_time: '21:30', all_day: false })
  })

  it('clearing the time makes it all-day and clears the end time too', async () => {
    await applyAction(act({ type: 'update_event', event_id: EVENT, start_time: null }), ctx)
    expect(writes()[0].values).toMatchObject({ start_time: null, all_day: true, end_time: null })
  })

  it('a change that does not touch the time leaves all_day alone', async () => {
    await applyAction(act({ type: 'update_event', event_id: EVENT, title: 'Dinner' }), ctx)
    expect(writes()[0].values).not.toHaveProperty('all_day')
  })

  it('writes nothing when there is nothing to change', async () => {
    expect(await applyAction(act({ type: 'update_event', event_id: EVENT }), ctx)).toBeNull()
    expect(log).toHaveLength(0)
  })

  it('reports an event that is gone (or is on another trip) instead of "done"', async () => {
    handler = () => ({ data: [], error: null })
    await expect(applyAction(act({ type: 'update_event', event_id: EVENT, title: 'x' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
  })

  it('passes the database\'s own message through', async () => {
    handler = () => ({ data: null, error: { message: 'permission denied' } })
    await expect(applyAction(act({ type: 'update_event', event_id: EVENT, title: 'x' }), ctx)).rejects.toThrow('permission denied')
  })
})

describe('create_event', () => {
  const insertOf = () => writes()[0].values as Record<string, unknown>
  beforeEach(() => {
    handler = () => ({ data: { id: 'new-event' }, error: null })
  })

  it('a time makes it timed, no time makes it all-day, and an explicit all_day wins', async () => {
    const base = { type: 'create_event', trip_id: TRIP, title: 'Dinner', event_date: '2027-01-12' }
    await applyAction(act({ ...base, start_time: '19:00' }), ctx)
    expect(insertOf().all_day).toBe(false)
    log.length = 0
    await applyAction(act(base), ctx)
    expect(insertOf().all_day).toBe(true)
    log.length = 0
    await applyAction(act({ ...base, all_day: false }), ctx)
    expect(insertOf().all_day).toBe(false)
  })
})

describe('options and questions', () => {
  it('update_option reads the option through its question on THIS trip, then updates and checks a row changed', async () => {
    handler = (call) => (call.op === 'select' ? { data: { id: OPTION, metadata: { a: 1 } }, error: null } : { data: [{ id: OPTION }], error: null })
    await applyAction(act({ type: 'update_option', option_id: OPTION, title: 'Ramen', metadata_patch: { b: 2 } }), ctx)
    const read = log[0]
    expect(read.selectCols).toContain('planning_sections!inner(trip_id)')
    expect(has(read, 'planning_sections.trip_id', TRIP) && has(read, 'id', OPTION)).toBe(true)
    expect(writes()[0].values).toMatchObject({ title: 'Ramen', metadata: { a: 1, b: 2 } })
    expect(writes()[0].selectCols).toBe('id')
  })

  it('update_option on an option that is not on this trip says it no longer exists, and writes nothing', async () => {
    handler = () => ({ data: null, error: null })
    await expect(applyAction(act({ type: 'update_option', option_id: OPTION, title: 'x' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
    expect(writes()).toHaveLength(0)
  })

  it('update_option that changes no row (deleted in between) is reported', async () => {
    handler = (call) => (call.op === 'select' ? { data: { id: OPTION, metadata: null }, error: null } : { data: [], error: null })
    await expect(applyAction(act({ type: 'update_option', option_id: OPTION, title: 'x' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
  })

  it('update_section is scoped to the trip and checked', async () => {
    await applyAction(act({ type: 'update_section', section_id: SECTION, title: 'Where do we eat?' }), ctx)
    const read = log[0]
    expect(read.table).toBe('planning_sections')
    expect(has(read, 'trip_id', TRIP)).toBe(true)
    expect(has(writes()[0], 'trip_id', TRIP)).toBe(true)
    handler = (call) => (call.op === 'select' ? { data: { id: SECTION, metadata: null }, error: null } : { data: [], error: null })
    await expect(applyAction(act({ type: 'update_section', section_id: SECTION, title: 'x' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
  })

  it('move_option needs both the option and the new question on this trip', async () => {
    await applyAction(act({ type: 'move_option', option_id: OPTION, to_section_id: SECTION }), ctx)
    expect(log.filter((c) => c.op === 'select').map((c) => c.table)).toEqual(['options', 'planning_sections'])
    expect(writes()[0].values).toEqual({ section_id: SECTION })
    log.length = 0
    handler = (call) => (call.table === 'planning_sections' && call.op === 'select' ? { data: null, error: null } : { data: [{ id: 'x' }], error: null })
    await expect(applyAction(act({ type: 'move_option', option_id: OPTION, to_section_id: SECTION }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
    expect(writes()).toHaveLength(0)
  })

  it('move_option to a ref that has not been applied yet asks for that one first', async () => {
    await expect(applyAction(act({ type: 'move_option', option_id: OPTION, to_section_id: 'ref:new-q' }), ctx)).rejects.toThrow(/approve that one first/)
    const refs = new Map([['new-q', SECTION]])
    await applyAction(act({ type: 'move_option', option_id: OPTION, to_section_id: 'ref:new-q' }), ctx, refs)
    expect(writes()[0].values).toEqual({ section_id: SECTION })
  })

  it('create_option checks the question is on this trip before adding to it', async () => {
    handler = (call) => (call.op === 'select' ? { data: null, error: null } : { data: { id: 'o' }, error: null })
    await expect(applyAction(act({ type: 'create_option', section_id: SECTION, title: 'Ramen' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
    expect(writes()).toHaveLength(0)
  })
})

describe('delete_request', () => {
  it('deletes only this trip\'s row and reports one that is already gone', async () => {
    await applyAction(act({ type: 'delete_request', entity_type: 'event', entity_id: EVENT, reason: 'dupe' }), ctx)
    expect(has(writes()[0], 'trip_id', TRIP) && has(writes()[0], 'id', EVENT)).toBe(true)
    handler = () => ({ data: [], error: null })
    await expect(applyAction(act({ type: 'delete_request', entity_type: 'booking', entity_id: EVENT, reason: 'dupe' }), ctx)).rejects.toThrow(ITEM_GONE_MESSAGE)
  })

  it('deletes an option only through its question on this trip', async () => {
    await applyAction(act({ type: 'delete_request', entity_type: 'option', entity_id: OPTION, reason: 'dupe' }), ctx)
    expect(log[0].selectCols).toContain('planning_sections!inner(trip_id)')
    expect(writes()[0].table).toBe('options')
  })
})
