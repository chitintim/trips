// @vitest-environment happy-dom
// Today says where a person stands in Money's words, including what to do when the amounts have moved since they were frozen (141, 2.3).
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const state = vi.hoisted(() => ({ me: 'me', manage: false }))
const people = ['me', 'olivia'].map((id) => ({ user_id: id, role: id === 'olivia' ? 'organizer' : 'participant', user: { full_name: `${id[0].toUpperCase()}${id.slice(1)} Person` } }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: state.manage }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => ({ data: { id: 't', base_currency: 'GBP', settlement_snapshot: null } }), useParticipants: () => ({ data: people }) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => ({ data: { expenses: [] } }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => ({ data: [{ id: 's', from_user_id: 'me', to_user_id: 'olivia', amount: 10, currency: 'GBP', status: 'suggested' }] }),
  useSettlementCarryovers: () => ({ data: [] }),
}))
vi.mock('../../expenses/money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))

import { useMoneyPosition } from './useMoneyPosition'
import { staleBalancesNote } from '../../../lib/cost/moneyEquation'
import type { Trip } from '../../../types'

const trip = { id: 't', base_currency: 'GBP', settlement_snapshot: {}, settlement_snapshot_by: 'olivia' } as unknown as Trip
const said = () => renderHook(() => useMoneyPosition(trip)).result.current!.view.headline

describe('stale frozen figures on Today', () => {
  it('asks a member to ask whoever froze them, by first name', () => {
    state.me = 'me'
    state.manage = false
    expect(said()).toBe(staleBalancesNote({ organiser: false, byViewer: false, ask: 'Olivia' }))
  })
  it('tells the organiser who froze them what to do', () => {
    state.me = 'olivia'
    state.manage = true
    expect(said()).toBe(staleBalancesNote({ organiser: true, byViewer: true, ask: null }))
  })
})
