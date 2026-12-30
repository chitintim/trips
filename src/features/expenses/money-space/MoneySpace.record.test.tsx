// @vitest-environment happy-dom
/** "Record a payment" on the Money screen is only for people on the trip: the database refuses everybody else, a site admin included (review 184, N3). */
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ me: 'ann' }))
const { read } = vi.hoisted(() => ({ read: (data: unknown) => ({ data, isSuccess: true, isError: false, isPending: false, isLoading: false, refetch: async () => ({ data }) }) }))
const roster = vi.hoisted(() => [{ user_id: 'ann', role: 'organizer', active: true, user: { id: 'ann', full_name: 'Ann Person' } }])

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: state.me } }) }))
// a site admin: may look at the trip and run it, on it or not
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: true, isTripOrganizer: false, isSiteAdmin: true }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => read(roster), useAllParticipants: () => read(roster) }))
vi.mock('../../../lib/queries/useExpenses', () => ({ useExpenses: () => read({ expenses: [], settlements: [] }) }))
vi.mock('../../../lib/queries/useCarriedBalances', () => ({ useCarriedBalances: () => ({ carryovers: [], known: true }) }))
vi.mock('../../../lib/queries/useHeld', () => ({ useMoneyRead: () => ({ known: true }) }))
vi.mock('./useMoneyInputsSettled', () => ({ useMoneyInputsSettled: () => true }))
vi.mock('../../../lib/queries/moneySaving', () => ({ useSavingPayment: () => false }))
// what the header is given is what is tested; the rest of the screen is left out
vi.mock('./MoneyPositionHeader', () => ({ MoneyPositionHeader: ({ onRecordPayment }: { onRecordPayment: (() => void) | null }) => (onRecordPayment ? <button>Record a payment</button> : <p>No record button</p>) }))
vi.mock('../settle-up/SettleUpTab', () => ({ SettleUpTab: () => null }))
vi.mock('../settle-up/RecordPaymentSheet', () => ({ RecordPaymentSheet: () => null }))
vi.mock('../settle-up/pay/PayReturnPrompt', () => ({ PayReturnPrompt: () => null }))
vi.mock('../quick-capture/KeptExpensesRow', () => ({ KeptExpensesRow: () => null }))
vi.mock('../editor/LazyExpenseEditor', () => ({ LazyExpenseEditor: () => null }))
vi.mock('../expenses-tab/ExpenseFeed', () => ({ ExpenseFeed: () => null }))
vi.mock('../my-spending/MySpendingTab', () => ({ MySpendingTab: () => null }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { MoneySpace } from './MoneySpace'
import type { Trip } from '../../../types'

afterEach(cleanup)

const show = (me: string, extra: object = {}) => {
  state.me = me
  const trip = { id: 't', name: 'Trip', base_currency: 'GBP', start_date: '2027-03-01', end_date: '2027-03-07', status: 'booking_details', settlement_snapshot: null, ...extra }
  renderWithProviders(<MoneySpace trip={trip as unknown as Trip} />)
  return screen.queryByRole('button', { name: 'Record a payment' })
}

describe('"Record a payment" on the Money screen', () => {
  it('is there for somebody on the trip', () => {
    expect(show('ann')).toBeTruthy()
  })
  it('is not there for a site admin who is not on it', () => {
    expect(show('zed')).toBeNull()
    expect(screen.getByText('No record button')).toBeTruthy()
  })
  it('is not there once balances are frozen', () => {
    expect(show('ann', { settlement_snapshot: { transactions: [] } })).toBeNull()
  })
})
