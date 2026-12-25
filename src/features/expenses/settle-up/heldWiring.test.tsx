// @vitest-environment happy-dom
/** Settle up gives the freeze preview and the frozen list what they need to say who a held person's line waits for (review 166 S2). */
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ settlements: [] as unknown[] }))
const people = vi.hoisted(() => ['anna', 'ben'].map((id) => ({ user_id: id, role: id === 'ben' ? 'organizer' : 'participant', active: true, confirmation_status: 'confirmed', user: { id, full_name: `${id[0]!.toUpperCase()}${id.slice(1)} Person` } })))
const { read, write } = vi.hoisted(() => ({
  read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }),
  write: () => ({ mutate: () => undefined, mutateAsync: async () => undefined, isPending: false }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'ben' } }) }))
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: true, isTripOrganizer: true }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useTrip: () => read({}), useTrips: () => read([]), useParticipants: () => read(people), useAllParticipants: () => read(people) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useShareLeftovers: write, useLeftoversPreview: () => read(undefined), useExpenses: () => read({ expenses: [], settlements: state.settlements }) }))
vi.mock('../../../lib/queries/useSettlements', () => ({
  useSettlements: () => read(state.settlements), useSettlementCarryovers: () => read([]), fetchSettlements: async () => state.settlements,
  useUpdateSettlementStatus: write, useFreezeSettlements: write, useUnfreezeSettlements: write, useCreateSettlementCarryover: write, useSettleOnBehalf: write,
  useReceiverDisputeReceipt: write, useRetractPayment: write, useAskReceiverAgain: write, useRemoveDuplicateSettlement: write, confirmReceivedPayment: async () => true,
}))
vi.mock('./pay/usePayees', () => ({ PAYEES_KEY: 'payees', EMPTY_PAYEE: { handles: {}, other: { rails: [] } }, usePayees: () => read({}) }))
vi.mock('./useCarryoverCandidates', () => ({ useCarryoverCandidates: () => read([]) }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ useActivityFeed: () => read([]), useLogActivity: write }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => () => undefined }))
vi.mock('../money-space/useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/useTripSecrets', () => ({ useTripSecrets: () => [] }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui/Toast'
import { SettleUpTab } from './SettleUpTab'
import type { Trip } from '../../../types'

afterEach(cleanup)

const row = (id: string, from: string, to: string, status: string) => ({ id, trip_id: 't', from_user_id: from, to_user_id: to, amount: 40, currency: 'GBP', status, created_at: '2027-03-10T00:00:00Z', settled_at: null, receipt_disputed_at: null, notes: null, payment_method: null })
/** Ben says nothing is owed by him; Anna owes only because of the £40 he says he sent her: she is held. */
const sent = row('w', 'ben', 'anna', 'marked_paid')
const show = (settlements: unknown[], frozen: boolean) => {
  state.settlements = settlements
  const trip = { id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', settlement_snapshot: frozen ? { created_at: '2027-03-10T00:00:00Z', transactions: [], balances: [] } : null }
  renderWithProviders(<ToastProvider><SettleUpTab trip={trip as unknown as Trip} /></ToastProvider>)
}
const WAITS = 'Waits for Anna to confirm your payment.'

describe('a held person’s listed line', () => {
  it('after the freeze, says what it waits for', () => {
    show([sent, row('l', 'anna', 'ben', 'suggested')], true)
    expect(screen.getByText(WAITS, { exact: false })).toBeTruthy()
  })

  it('in the freeze preview, says what it waits for', () => {
    show([sent], false)
    fireEvent.click(screen.getByRole('button', { name: 'Freeze balances' }))
    expect(screen.getByRole('dialog', { name: 'Freeze balances?' }).textContent).toContain(WAITS)
  })
})
