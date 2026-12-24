// @vitest-environment happy-dom
// Money from other trips: a debt that has already been sent (waiting to be confirmed) is not offered to be carried over, or it could be paid twice.
import { describe, expect, it, vi } from 'vitest'
import { waitFor } from '@testing-library/react'

const db = vi.hoisted(() => ({
  settlements: [] as Record<string, unknown>[],
  carryovers: [] as Record<string, unknown>[],
  expenses: null as Record<string, unknown>[] | null,
  people: ['me', 'sam'],
  // who organises which trip, and the source trip's state
  organises: [] as string[],
  source: {} as Record<string, unknown>,
  deleted: [] as string[],
}))

vi.mock('../../../lib/supabase', () => {
  const rows = (table: string, filters: Record<string, unknown>) => {
    if (table === 'trips') return 'in:id' in filters ? [{ id: 'old', base_currency: 'GBP' }, { id: 'now', base_currency: 'GBP' }] : { base_currency: 'GBP' }
    if (table === 'trip_participants') {
      if (filters['neq:trip_id']) return [{ trip_id: 'old', trips: { id: 'old', name: 'Sicily', status: 'trip_completed', base_currency: 'GBP', ...db.source } }]
      const trip = filters['eq:trip_id'] as string
      return db.people.map((id) => ({
        user_id: id,
        role: id === 'me' && db.organises.includes(trip) ? 'organizer' : 'participant',
        user: { full_name: id === 'sam' ? 'Sam Jones' : id, deleted_at: db.deleted.includes(id) ? '2026-01-01' : null },
      }))
    }
    // Sam paid £100 for the two of us: I owe Sam £50
    if (table === 'expenses' && db.expenses) return db.expenses
    if (table === 'expenses')
      return [{ id: 'e1', trip_id: 'old', paid_by: 'sam', amount: 100, currency: 'GBP', base_currency_amount: 100, fx_rate: 1, participant_ids: ['me', 'sam'], ai_parsed: false, status: null, splits: [{ user_id: 'me', amount: 50, base_currency_amount: 50 }, { user_id: 'sam', amount: 50, base_currency_amount: 50 }] }]
    if (table === 'settlements') return db.settlements
    if (table === 'settlement_carryovers') return db.carryovers.filter((c) => c.trip_id === 'old' || c.source_trip_id === 'old')
    return []
  }
  const from = (table: string) => {
    const filters: Record<string, unknown> = {}
    const q: Record<string, unknown> = {
      then: (resolve: (v: unknown) => void) => resolve({ data: rows(table, filters), error: null }),
    }
    for (const m of ['select', 'eq', 'neq', 'in', 'or', 'order', 'range', 'single']) q[m] = (column?: string, value?: unknown) => ((filters[`${m}:${column}`] = value ?? true), q)
    return q
  }
  return { supabase: { from } }
})

import { renderHookWithProviders } from '../../../test/renderWithProviders'
import { useCarryoverCandidates } from './useCarryoverCandidates'

const waiting = (from: string, to: string, amount: number) => ({ id: `s-${from}-${amount}`, trip_id: 'old', from_user_id: from, to_user_id: to, amount, currency: 'GBP', status: 'marked_paid', created_at: '2026-01-01T00:00:00Z' })

describe('money from other trips with a payment waiting to be confirmed', () => {
  it.each([
    ['nothing sent', [], [-50]],
    ['sent in full: nothing to carry over', [waiting('me', 'sam', 50)], []],
    ['part of it sent: only the rest', [waiting('me', 'sam', 20)], [-30]],
    // Sam would owe the £30 only because of money they have not confirmed: nothing is carried until they have (147 HP 1)
    ['more than it sent: the difference waits for their answer', [waiting('me', 'sam', 80)], []],
    // Sam's £10, not confirmed by me, would add to what I owe there: only the £50 that stands without it is carried
    ['one in the other direction, not confirmed: not carried', [waiting('sam', 'me', 10)], [-50]],
    ['one in the other direction, confirmed: carried too', [{ ...waiting('sam', 'me', 10), status: 'confirmed' }], [-60]],
  ])('%s', async (_name, settlements, expected) => {
    db.settlements = settlements as Record<string, unknown>[]
    db.carryovers = []
    const { result } = renderHookWithProviders(() => useCarryoverCandidates('now', 'me'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect((result.current.data ?? []).map((c) => c.netAmount)).toEqual(expected)
  })

  // What was folded before and what has been sent since come off the debt once each, never one of them twice.
  it.each([
    ['part folded, the rest sent: nothing left', 20, [waiting('me', 'sam', 30)], []],
    // the database holds one line a source trip and direction, so a pair that has been brought over once is not offered again (already_carried)
    ['part folded, part sent: not offered a second time', 20, [waiting('me', 'sam', 10)], []],
    ['all folded and nothing sent: nothing left', 50, [], []],
  ])('%s', async (_name, folded, settlements, expected) => {
    db.settlements = settlements as Record<string, unknown>[]
    db.carryovers = [{ id: 'c1', trip_id: 'now', source_trip_id: 'old', from_user_id: 'me', to_user_id: 'sam', amount: folded, currency: 'GBP' }]
    const { result } = renderHookWithProviders(() => useCarryoverCandidates('now', 'me'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect((result.current.data ?? []).map((c) => c.netAmount)).toEqual(expected)
  })})

// Review 132 M1: "old" had a £50 debt brought into it from an earlier trip, and it has been paid here. It is not money lent.
describe('money brought into the source trip', () => {
  it.each([
    ['paid there: nothing comes back the other way', 'confirmed', [-50]],
    ['sent there, waiting: nothing comes back either', 'marked_paid', [-50]],
  ])('%s', async (_name, status, expected) => {
    // "old" owes its own £50 and was also given £50 from "older", which has since been paid: only its own is left.
    db.carryovers = [{ id: 'c0', trip_id: 'old', source_trip_id: 'older', from_user_id: 'me', to_user_id: 'sam', amount: 50, currency: 'GBP' }]
    db.settlements = [{ ...waiting('me', 'sam', 50), status }]
    const { result } = renderHookWithProviders(() => useCarryoverCandidates('now', 'me'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect((result.current.data ?? []).map((c) => c.netAmount)).toEqual(expected)
  })
})

// 143 item 8, 140 fault B1: what is offered comes from each person's position on the source trip, never from pairs of expenses.
describe('a source trip that is all square', () => {
  it.each(['sam', 'me', 'kim'])('offers %s nothing, although two pairs of expenses do not cancel', async (viewer) => {
    const lent = (id: string, payer: string, owes: string) => ({ id, trip_id: 'old', paid_by: payer, amount: 30, currency: 'GBP', fx_rate: 1, ai_parsed: false, status: null, splits: [{ user_id: owes, amount: 30, base_currency_amount: 30 }] })
    db.people = ['me', 'sam', 'kim']
    // Me paid for Sam, Sam paid for Kim: Kim paying me settles everybody
    db.expenses = [lent('e1', 'me', 'sam'), lent('e2', 'sam', 'kim')]
    db.settlements = [{ ...waiting('kim', 'me', 30), status: 'confirmed' }]
    db.carryovers = []
    const { result } = renderHookWithProviders(() => useCarryoverCandidates('now', viewer))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual([])
    db.people = ['me', 'sam']
    db.expenses = null
  })
})

// What the database would refuse from the person looking is said on the candidate (carryRefusal), so that no screen offers it.
describe('who may bring a balance over', () => {
  const listed = { id: 'l1', trip_id: 'old', from_user_id: 'me', to_user_id: 'sam', amount: 50, currency: 'GBP', status: 'suggested' }
  const frozen = { settlement_snapshot: {} }
  it.each([
    ['organises this trip, open source', ['now'], {}, [], [], null],
    ['does not organise this trip', ['old'], {}, [], [], 'not_organiser'],
    ['frozen source, organises both', ['now', 'old'], frozen, [listed], [], null],
    ['frozen source, organises only this trip', ['now'], frozen, [listed], [], 'source_frozen'],
    ['frozen source, organises neither', [], frozen, [listed], [], 'source_frozen'],
    ['frozen source with nothing listed to change', ['now'], frozen, [], [], null],
    ['archived source', ['now', 'old'], { archived_at: '2026-01-01' }, [], [], 'source_archived'],
    ['the other has deleted their account', ['now', 'old'], {}, [], ['sam'], 'account_deleted'],
  ])('%s', async (_name, organises, source, settlements, deleted, refused) => {
    Object.assign(db, { people: ['me', 'sam'], expenses: null, carryovers: [], organises, source, settlements, deleted })
    const { result } = renderHookWithProviders(() => useCarryoverCandidates('now', 'me'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect((result.current.data ?? []).map((c) => [c.netAmount, c.refused])).toEqual([[-50, refused]])
    Object.assign(db, { organises: [], source: {}, deleted: [] })
  })
})
