// @vitest-environment happy-dom
/**
 * Held payments, app side (review 143 item 2; 147 HP 1): Settle up, Today, the to-dos and the offers from other trips give one answer on the shared
 * cases in supabase/functions/_shared/money/heldCases.json (the server reads the same file: heldEverywhere.test.ts and heldAssistant.test.ts there).
 * Somebody who owes only because of money not yet confirmed is asked for nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import held from '../../../../supabase/functions/_shared/money/heldCases.json'

const state = vi.hoisted(() => ({ me: '', expenses: [] as unknown[], settlements: [] as unknown[], frozen: false }))
const people = ['sam', 'olivia'].map((id) => ({ user_id: id, role: id === 'olivia' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { full_name: `${id} Person` } }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't', base_currency: 'GBP', settlement_snapshot: state.frozen ? {} : null } }), useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: state.settlements }), useSettlementCarryovers: () => ({ data: [] }) }))

import { heldPayers } from './heldPayments'
import { carryableDebts } from '../../../lib/money/position'
import { carryOffers } from './carryOffers'
import { usePayees } from '../../today/lib/usePayees'
import { useHeld } from '../../../lib/queries/useHeld'
import { moneyForTodos } from '../../../lib/queries/useTodos'
import { computeInfo, computeTodos } from '../../../lib/todos/computeTodos'
import { positions } from '../../../lib/money/position'
import type { TripSnapshot } from '../../../lib/todos/types'
import type { Trip } from '../../../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

const NOW = new Date('2027-03-20T09:00:00Z')
const trip = (frozen: boolean) =>
  ({ id: 't', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', settlement_snapshot: frozen ? {} : null }) as unknown as Trip
const ids = held.people

describe.each(held.cases)('$name', (c) => {
  const expenses = c.expenses as unknown as ExpenseWithDetails[]
  const rows = c.settlements as unknown as Settlement[]
  const isHeld = (c.held as string[]).includes(c.payer)
  beforeEach(() => {
    state.me = c.payer
    state.expenses = expenses
    state.settlements = rows
  })

  it('the rule', () => {
    for (const frozen of [true, false]) {
      expect([...heldPayers({ expenses, settlements: rows, participantIds: ids, baseCurrency: 'GBP', frozen })]).toEqual(c.held)
    }
  })

  it('the most that may be carried off the payer', () => {
    for (const frozen of [true, false]) {
      expect(carryableDebts({ expenses, settlements: rows, participantIds: ids, baseCurrency: 'GBP', frozen }).get(c.payer) ?? 0).toBe(Math.round(c.carry * 100))
    }
  })

  it('to-dos and the line under them', () => {
    for (const frozen of [true, false]) {
      const t = trip(frozen)
      const snapshot = { trip: t, participants: people, allParticipants: people, sections: [], votes: [], passes: [], actions: [], checklists: [], expenses, settlements: rows, travelEvents: [], bookings: [], ...moneyForTodos(t, ids, expenses, rows, [], NOW) } as unknown as TripSnapshot
      const asked = [...computeTodos(snapshot, c.payer, NOW).filter((x) => x.kind === 'pay'), ...computeInfo(snapshot, c.payer, NOW)]
      expect(asked.length > 0).toBe(!isHeld)
    }
  })

  it('Today: who "You owe" goes to, and whether it offers Settle up', () => {
    const owed = -positions({ expenses, settlements: rows, participantIds: ids, baseCurrency: 'GBP' }).get(c.payer)! / 100
    for (const frozen of [true, false]) {
      state.frozen = frozen
      expect(renderHook(() => usePayees(trip(frozen), owed)).result.current).toEqual(isHeld ? [] : [c.receiver])
      state.frozen = frozen
      expect(renderHook(() => useHeld('t', c.payer)).result.current).toMatchObject({ known: true, held: isHeld })
    }
  })

  it('offers from another trip: nothing is carried onto somebody who is held there', () => {
    const source = { expenses, settlements: rows, carryovers: [], participantIds: ids, baseCurrency: 'GBP' }
    for (const frozen of [true, false]) {
      for (const me of ids) {
        const offered = carryOffers({ ...source, frozen }, me)
        // a pair that looks recorded twice is offered to nobody (carryOffers' own rule)
        if (c.name.startsWith('sent twice')) expect(offered.size).toBe(0)
        else expect(offered.size > 0).toBe(!isHeld)
        // never more than the carry figure off the payer, whoever looks
        if (offered.size > 0) expect(Math.abs([...offered.values()][0]!)).toBe(Math.round(c.carry * 100))
      }
    }
  })
})
