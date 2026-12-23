// @vitest-environment happy-dom
/**
 * Saving a saved itemised receipt as a plain split, from the SCREEN to the database call: the exact keys sent. The database refuses any other key
 * (`convert_to_plain_expense` once got `status` and `ai_parsed` from the screen, and every such save failed).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { ToastProvider } from '../../../components/ui'
import { ExpenseEditorWizard } from './ExpenseEditorWizard'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Trip } from '../../../types'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('react-router-dom', async (original) => ({ ...(await original<typeof import('react-router-dom')>()), useNavigate: () => vi.fn() }))
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'u1' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ isTripOrganizer: false, isSiteAdmin: false }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({ useTimeline: () => ({ data: [] }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', () => ({ useAllParticipants: () => ({ data: [] }) }))
/** The expense as the database holds it at the save: nobody else has touched it. */
vi.mock('./freshReceipt', () => ({ CANNOT_CHECK: '', readFresh: vi.fn(async () => ({ expense: receipt, people: [{ user_id: 'u1', active: true }, { user_id: 'u2', active: true }], done: [], notThere: [] })) }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-11-01', end_date: '2026-11-10' } as unknown as Trip
const participants = ['u1', 'u2'].map((id) => ({ user_id: id, user: { id, full_name: id } })) as unknown as ParticipantWithUser[]
const receipt = {
  id: 'e1', trip_id: 't1', description: 'Izakaya', amount: 20, currency: 'GBP', category: 'food', vendor_name: null, payment_date: '2026-11-02', paid_by: 'u1', participant_ids: ['u1', 'u2'],
  receipt_url: null, fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null, ai_parsed: true, status: 'unallocated', updated_at: '2026-11-02T10:00:00+00:00',
  splits: [], claims: [], allocation_link: { code: 'abcd1234' },
  line_items: [{ id: 'l1', line_number: 1, name_original: 'Ramen', name_english: null, quantity: 1, unit_price: 20, subtotal: 20, tax_amount: 0, service_amount: 0, line_discount_amount: 0, total_amount: 20, shared_by_all: false }],
} as unknown as ExpenseWithDetails

const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(400)))
const click = async (el: Element) => {
  fireEvent.click(el)
  await settle()
}

beforeEach(() => {
  vi.useFakeTimers()
  resetSupabaseMock()
  supabaseMock.rpc.mockResolvedValue({ data: { id: 'e1', created: false, replayed: false, updated_at: 'T1' }, error: null })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('itemised receipt saved as an equal split', () => {
  it('sends convert_to_plain_expense exactly these keys', async () => {
    renderWithProviders(
      <ToastProvider>
        <ExpenseEditorWizard isOpen onClose={() => {}} trip={trip} participants={participants} allExpenses={[receipt]} editingExpense={receipt} draftOwnerId="u1" />
      </ToastProvider>,
    )
    await settle()
    await click(screen.getByRole('button', { name: 'Back' }))
    if (!screen.queryByText('Itemised')) await click(screen.getByRole('button', { name: /^(Split|Itemised between)/ }))
    await click(screen.getByRole('button', { name: 'Equal' }))
    fireEvent.submit(document.querySelector('form')!)
    await settle()
    // it gives the other person a share they did not have, which is said first
    await click(screen.getByRole('button', { name: 'Save anyway' }))

    const calls = supabaseMock.rpc.mock.calls.filter(([fn]) => fn === 'convert_to_plain_expense')
    expect(calls).toHaveLength(1)
    const args = calls[0][1] as { p_expense: Record<string, unknown>; p_splits: Array<Record<string, unknown>> }
    expect(Object.keys(args).sort()).toEqual(['p_expected_updated_at', 'p_expense', 'p_expense_id', 'p_splits'])
    expect(Object.keys(args.p_expense).sort()).toEqual(['amount', 'category', 'currency', 'description', 'paid_by', 'payment_date', 'receipt_url', 'vendor_name'])
    expect(args.p_splits.map((s) => Object.keys(s).sort())).toEqual(Array(2).fill(['amount', 'base_currency_amount', 'percentage', 'shares', 'split_type', 'user_id']))
  })
})
