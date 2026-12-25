// @vitest-environment happy-dom
// "You owe £… to …": a name only when the payments listed say the same as the figure.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const state = vi.hoisted(() => ({ expenses: [] as unknown[], settlements: [] as unknown[] }))
const people = ['me', 'olivia', 'jun'].map((id) => ({ user_id: id, user: { full_name: `${id[0].toUpperCase()}${id.slice(1)} Person` } }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't', base_currency: 'GBP', settlement_snapshot: null } }), useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: state.expenses } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: state.settlements }), useSettlementCarryovers: () => ({ data: [] }) }))

import { usePayees } from './usePayees'
import type { Trip } from '../../../types'

const expense = (id: string, paidBy: string, amount: number, among: string[]) => ({
  id,
  paid_by: paidBy,
  amount,
  currency: 'GBP',
  base_currency_amount: amount,
  status: 'confirmed',
  split_type: 'equal',
  splits: among.map((user_id) => ({ user_id, amount: amount / among.length, base_currency_amount: amount / among.length })),
})
const row = (from: string, to: string, amount: number, currency = 'GBP') => ({ id: `${from}-${to}`, from_user_id: from, to_user_id: to, amount, currency, status: 'suggested' })
const trip = (frozen: boolean) => ({ id: 't', base_currency: 'GBP', settlement_snapshot: frozen ? {} : null }) as unknown as Trip
const names = (frozen: boolean, owed: number | null) => renderHook(() => usePayees(trip(frozen), owed)).result.current

beforeEach(() => {
  state.expenses = [expense('e1', 'olivia', 90, ['me', 'olivia', 'jun'])]
  state.settlements = []
})

describe('suggested payments', () => {
  it('names who the figure goes to', () => {
    expect(names(false, 30)).toEqual(['Olivia'])
  })
  it('leaves names out when my rows do not add up to the figure', () => {
    expect(names(false, 20)).toEqual([])
    expect(names(false, null)).toEqual([])
  })
})

describe('frozen rows', () => {
  it('names everybody I pay when they add up to the figure', () => {
    state.settlements = [row('me', 'olivia', 20), row('me', 'jun', 10)]
    expect(names(true, 30)).toEqual(['Olivia', 'Jun'])
    expect(names(true, 25)).toEqual([])
  })
  it('a payment listed back to me: no names, even when the difference is the figure', () => {
    state.settlements = [row('me', 'olivia', 40), row('jun', 'me', 10)]
    expect(names(true, 30)).toEqual([])
    expect(names(true, 40)).toEqual([])
  })
  it('a row in another currency cannot be added up: no names', () => {
    state.settlements = [row('me', 'olivia', 30, 'JPY')]
    expect(names(true, 30)).toEqual([])
  })
})
