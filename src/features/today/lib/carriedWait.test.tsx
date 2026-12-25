// @vitest-environment happy-dom
// Until everything the money is made of has been read (the balances carried from other trips included), Today has no figure, names nobody to pay and
// does not know whether the person is held: unknown is not "no".
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

type Read = { data: unknown; isLoading: boolean; isError: boolean; refetch: () => void }
const state = vi.hoisted(() => ({ missing: null as null | { read: string; loading: boolean }, carried: null as unknown }))
const people = ['me', 'olivia'].map((id) => ({ user_id: id, role: 'participant', user: { full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } }))
const dinner = { id: 'e', paid_by: 'olivia', amount: 40, currency: 'GBP', base_currency_amount: 40, status: 'confirmed', split_type: 'equal', splits: ['me', 'olivia'].map((user_id) => ({ user_id, amount: 20, base_currency_amount: 20 })) }
const trip = { id: 't', base_currency: 'GBP', settlement_snapshot: null }
const of = (name: string, data: unknown): Read =>
  state.missing?.read === name ? { data: undefined, isLoading: state.missing.loading, isError: !state.missing.loading, refetch: () => {} } : { data, isLoading: false, isError: false, refetch: () => {} }
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => of('trip', trip), useParticipants: () => of('people', people), useAllParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => of('expenses', { expenses: [dinner] }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({ useSettlements: () => of('payments', []), useSettlementCarryovers: () => of('carried', []) }))
vi.mock('../../expenses/money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))

import { useMoneyPosition } from './useMoneyPosition'
import { usePayees } from './usePayees'
import { useHeld, useMoneyRead } from '../../../lib/queries/useHeld'
import type { Trip } from '../../../types'

const read = () => renderHook(() => ({ position: useMoneyPosition(trip as Trip), payees: usePayees(trip as Trip, 20), held: useHeld('t', 'me'), money: useMoneyRead('t') })).result.current

describe('Today and the money it has not read', () => {
  const READS = ['trip', 'people', 'expenses', 'payments', 'carried']
  it.each(READS.flatMap((name) => [[name, true], [name, false]] as const))('says nothing while "%s" is missing (still loading: %s)', (name, loading) => {
    state.missing = { read: name, loading }
    const { position, payees, held, money } = read()
    if (name !== 'trip') expect(position).toBeNull()
    expect(payees).toEqual([])
    expect(held).toMatchObject({ known: false, pending: loading, carriedFailed: name === 'carried' && !loading })
    expect(held).not.toHaveProperty('held')
    expect(money.known).toBe(false)
  })

  it('says it all once everything is read', () => {
    state.missing = null
    const { position, payees, held } = read()
    expect(position?.amount).toBe(20)
    expect(payees).toEqual(['Olivia'])
    expect(held).toEqual({ known: true, held: false })
  })
})
