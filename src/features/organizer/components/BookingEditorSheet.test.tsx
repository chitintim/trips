// @vitest-environment happy-dom
// BUG-PLAN-03: a booking is ONE all-or-nothing call (booking + plan entry + expense + links). A retry sends the same ids, a frozen trip refuses it whole, and the
// cancellation deadline is read and written on the trip's clock without moving.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useParticipants: () => ({ data: [{ user_id: 'u1', active: true, confirmation_status: 'confirmed', role: 'organizer' }, { user_id: 'u2', active: true, confirmation_status: 'confirmed', role: 'participant' }] }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/usePlanning')>()), useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useBookings')>()), useBookings: () => ({ data: [] }), useUnmarkBooked: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('../../places', () => ({ PlacePicker: () => null, PlaceChip: () => null }))
vi.mock('../../../lib/fx/resolveExpenseFxFields', async (orig) => ({
  ...(await orig<typeof import('../../../lib/fx/resolveExpenseFxFields')>()),
  resolveExpenseFxFields: vi.fn(async () => ({ fx_rate: null, fx_rate_date: null, base_currency_amount: null, rate_source: null })),
}))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { BookingEditorSheet } from './BookingEditorSheet'
import type { Trip } from '../../../types'
import type { Booking } from '../../../lib/queries/useBookings'

const trip = { id: 'trip-1', base_currency: 'GBP', start_date: '2027-01-10', end_date: '2027-01-17', time_zone: 'Asia/Tokyo', settlement_snapshot: null, confirmation_enabled: false } as unknown as Trip
const RESULT = { id: 'b', created: true, replayed: false, expense_id: 'e', timeline_event_id: 'v', updated_at: 'now' }

function renderSheet(props: Partial<React.ComponentProps<typeof BookingEditorSheet>> = {}) {
  const onClose = vi.fn()
  renderWithProviders(
    <ToastProvider>
      <BookingEditorSheet isOpen onClose={onClose} trip={trip} booking={null} {...props} />
    </ToastProvider>
  )
  return onClose
}
const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const saveCalls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === 'save_booking')

beforeEach(() => {
  resetSupabaseMock()
  // the "is the trip frozen right now?" read the sheet makes before an expense write
  supabaseMock.from.mockImplementation(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settlement_snapshot: null }, error: null }) }) }) }))
})

describe('BookingEditorSheet', () => {
  it('a new booking with an event and an expense is ONE save_booking call, and a double tap does not send two', async () => {
    let release!: (v: unknown) => void
    supabaseMock.rpc.mockReturnValue(new Promise((res) => { release = res }))
    const onClose = renderSheet()
    fill(/what did you book/i, 'Chalet Marmottes')
    fill(/amount paid/i, '300')
    fill(/^date of stay \/ travel/i, '2027-01-10')
    const save = screen.getByRole('button', { name: /track booking/i })
    fireEvent.click(save)
    fireEvent.click(save)
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    const args = saveCalls()[0][1]
    expect(args.p_booking).toMatchObject({ trip_id: 'trip-1', title: 'Chalet Marmottes', amount: 300, currency: 'GBP', booking_date: '2027-01-10' })
    expect(args.p_event).toMatchObject({ title: 'Chalet Marmottes', event_date: '2027-01-10' })
    expect(args.p_expense.expense).toMatchObject({ amount: 300, paid_by: 'u1', payment_date: '2027-01-10', participant_ids: ['u1', 'u2'] })
    expect(args.p_expense.splits.map((s: { amount: number }) => s.amount)).toEqual([150, 150])
    expect(args.p_expense.id).not.toBe(args.p_event.id)
    expect(args.p_client_id).toMatch(/^[0-9a-f-]{36}$/)
    expect(args.p_expected_updated_at).toBeNull()
    // nothing else was written: the only table access is the read of the trip's frozen flag, no separate booking, event or expense insert
    expect(supabaseMock.from.mock.calls.map((c) => c[0])).toEqual(['trips'])
    release({ data: RESULT, error: null })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(saveCalls()).toHaveLength(1)
  })

  it('a failure keeps the sheet open with the form filled, and the retry sends the SAME ids', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Balances are frozen while people settle up.', code: 'P0001', hint: 'frozen' } })
    const onClose = renderSheet()
    fill(/what did you book/i, 'Chalet')
    fill(/amount paid/i, '300')
    fill(/^date of stay \/ travel/i, '2027-01-10')
    fireEvent.click(screen.getByRole('button', { name: /track booking/i }))
    expect(await screen.findByText(/could not save booking/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getByLabelText(/what did you book/i) as HTMLInputElement).value).toBe('Chalet')
    supabaseMock.rpc.mockResolvedValueOnce({ data: RESULT, error: null })
    fireEvent.click(screen.getByRole('button', { name: /track booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(2))
    const [a, b] = saveCalls().map((c) => c[1])
    expect([b.p_client_id, b.p_event.id, b.p_expense.id]).toEqual([a.p_client_id, a.p_event.id, a.p_expense.id])
  })

  it('editing sends the booking id and its stamp, and does NOT send the cancellation deadline unless it was changed (it showed UTC and moved on every save)', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { ...RESULT, created: false }, error: null })
    const booking = {
      id: 'b1', trip_id: 'trip-1', title: 'Chalet', vendor: null, confirmation_ref: null, booked_by: 'u1', amount: null, currency: 'GBP', booking_date: '2027-01-10', status: 'reserved',
      cancellation_deadline: '2027-01-03T08:00:00+00:00', refundable: false, notes: null, option_id: null, place_id: null, expense_id: null, timeline_event_id: null, document_url: null,
      created_at: 'c', updated_at: '2026-12-20T10:00:00.123456+00:00',
    } as Booking
    const onClose = renderSheet({ booking })
    // 08:00 UTC is 17:00 on the trip's clock (Tokyo), whatever zone the device is in
    expect((screen.getByLabelText(/free cancellation until/i) as HTMLInputElement).value).toBe('2027-01-03T17:00')
    fill(/what did you book/i, 'Chalet (renamed)')
    fireEvent.click(screen.getByRole('button', { name: /save booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    const args = saveCalls()[0][1]
    expect(args.p_client_id).toBe('b1')
    expect(args.p_expected_updated_at).toBe('2026-12-20T10:00:00.123456+00:00')
    expect(args.p_booking.title).toBe('Chalet (renamed)')
    expect('cancellation_deadline' in args.p_booking).toBe(false)
    expect('trip_id' in args.p_booking).toBe(false)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('refuses an end date before the start date, then sends a corrected one', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: RESULT, error: null })
    renderSheet()
    fill(/what did you book/i, 'Chalet')
    fill(/^date of stay \/ travel/i, '2027-01-12')
    fill(/^end date/i, '2027-01-11')
    fireEvent.click(screen.getByRole('button', { name: /track booking/i }))
    expect(await screen.findByText(/end date must be on or after/i)).toBeTruthy()
    expect(saveCalls()).toHaveLength(0)
    fill(/^end date/i, '2027-01-14')
    fireEvent.click(screen.getByRole('button', { name: /track booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    expect(saveCalls()[0][1].p_booking.end_date).toBe('2027-01-14')
  })
})
