// @vitest-environment happy-dom
/** A held person (owes only because of money not yet confirmed) is not told they owe when they think of dropping out, nor listed as to pay the organiser. */
import { cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ settlements: [] as unknown[], expenses: [] as unknown[] }))
const people = vi.hoisted(() => ['anna', 'ben'].map((id) => ({ user_id: id, active: true, role: 'participant', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't', base_currency: 'GBP', settlement_snapshot: null } }), useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses, settlements: state.settlements } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: state.settlements }), useSettlementCarryovers: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', () => ({ useBookings: () => ({ data: [] }) }))

import { BookedForYou } from './BookedForYou'
import { useSettleRows } from '../lib/useSettleRows'

afterEach(cleanup)
const sent = { id: 'w', trip_id: 't', from_user_id: 'ben', to_user_id: 'anna', amount: 40, currency: 'GBP', status: 'marked_paid', created_at: '2027-01-01T00:00:00Z', receipt_disputed_at: null }
const room = { id: 'e', trip_id: 't', description: 'Room', amount: 100, currency: 'GBP', fx_rate: null, paid_by: 'anna', line_items: [], claims: [], splits: [{ user_id: 'ben', amount: 100 }] }
const draw = (userId: string) => render(<BookedForYou tripId="t" userId={userId} activeUserIds={['anna', 'ben']} baseCurrency="GBP" frozen={false} />).container.textContent!

describe('dropping out', () => {
  it('tells a held person there is a payment waiting, not that they owe', () => {
    state.settlements = [sent]
    state.expenses = []
    const said = draw('anna')
    expect(said).toContain("A payment to you is waiting to be confirmed. Nothing to pay back until you've confirmed it.")
    expect(said).not.toContain('you owe')
    expect(renderHook(() => useSettleRows('t')).result.current?.map((r) => r.held)).toEqual([true])
  })

  it('tells a person who really owes what they owe', () => {
    state.settlements = []
    state.expenses = [room]
    expect(draw('ben')).toContain('At the moment you owe £100.00 to Anna.')
  })
})
