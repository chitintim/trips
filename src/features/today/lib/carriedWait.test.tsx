// @vitest-environment happy-dom
// Until the balances carried from other trips have been read, Today has no figure, names nobody to pay and offers nothing to pay.
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const state = vi.hoisted(() => ({ carried: { data: undefined as unknown[] | undefined, isLoading: true } }))
const people = ['me', 'olivia'].map((id) => ({ user_id: id, role: 'participant', user: { full_name: `${id[0].toUpperCase()}${id.slice(1)} Person` } }))
const dinner = { id: 'e', paid_by: 'olivia', amount: 40, currency: 'GBP', base_currency_amount: 40, status: 'confirmed', split_type: 'equal', splits: ['me', 'olivia'].map((user_id) => ({ user_id, amount: 20, base_currency_amount: 20 })) }
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => ({ data: people }), useAllParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: [dinner] } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => ({ data: [] }), useSettlementCarryovers: () => state.carried }))
vi.mock('../../expenses/money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))

import { useMoneyPosition } from './useMoneyPosition'
import { usePayees } from './usePayees'
import { useHeld } from './useHeld'
import type { Trip } from '../../../types'

const trip = { id: 't', base_currency: 'GBP', settlement_snapshot: null } as unknown as Trip
const read = () => renderHook(() => ({ position: useMoneyPosition(trip), payees: usePayees(trip, 20), held: useHeld(trip) })).result.current

describe('Today and the carried balances', () => {
  it.each([
    ['being read for the first time', { data: undefined, isLoading: true }],
    ['not to be had (the read failed, or no signal and nothing saved)', { data: undefined, isLoading: false }],
  ])('says nothing while they are %s', (_when, carried) => {
    state.carried = carried
    const { position, payees, held } = read()
    expect(position).toBeNull()
    expect(payees).toEqual([])
    // true = nothing to pay is offered
    expect(held).toBe(true)
  })

  it('says it all once they are read', () => {
    state.carried = { data: [], isLoading: false }
    const { position, payees, held } = read()
    expect(position?.amount).toBe(20)
    expect(payees).toEqual(['Olivia'])
    expect(held).toBe(false)
  })
})
