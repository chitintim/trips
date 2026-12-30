// @vitest-environment happy-dom
// BUG-PLAN-03: a booking is ONE all-or-nothing call (booking + plan entry + expense + links). A retry sends the same ids, a frozen trip refuses it whole, and the
// cancellation deadline is read and written on the trip's clock without moving.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  log: vi.fn(),
  unmark: vi.fn(async (_vars: unknown) => ({})),
  sections: [] as unknown[],
  role: 'organizer',
  siteRole: 'member',
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/activity', () => ({ useTripActivityLog: () => h.log }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useCurrentUserRow: () => ({ data: { role: h.siteRole } }), useParticipants: () => ({ data: [{ user_id: 'u1', active: true, confirmation_status: 'confirmed', role: h.role }, { user_id: 'u2', active: true, confirmation_status: 'confirmed', role: 'participant' }] }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/usePlanning')>()), useSections: () => ({ data: h.sections }) }))
vi.mock('../../../lib/queries/useBookings', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useBookings')>()), useBookings: () => ({ data: [] }), useUnmarkBooked: () => ({ mutateAsync: h.unmark, isPending: false }) }))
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
  h.log.mockClear()
  h.unmark.mockClear()
  h.sections = []
  h.role = 'organizer'
  h.siteRole = 'member'
  // the "is the trip frozen right now?" read the sheet makes before an expense write
  supabaseMock.from.mockImplementation(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settlement_snapshot: null }, error: null }) }) }) }))
})

describe('BookingEditorSheet', () => {
  it('a new booking with an event and an expense is ONE save_booking call, and a double tap does not send two', async () => {
    let release!: (v: unknown) => void
    supabaseMock.rpc.mockReturnValue(new Promise((res) => { release = res }))
    const onClose = renderSheet()
    fill(/what did you book/i, 'Chalet Marmottes')
    fill(/^amount$/i, '300')
    fill(/^date of stay \/ travel/i, '2027-01-10')
    const save = screen.getByRole('button', { name: /add booking/i })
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
    fill(/^amount$/i, '300')
    fill(/^date of stay \/ travel/i, '2027-01-10')
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    expect(await screen.findByText(/couldn't save booking/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect((screen.getByLabelText(/what did you book/i) as HTMLInputElement).value).toBe('Chalet')
    supabaseMock.rpc.mockResolvedValueOnce({ data: RESULT, error: null })
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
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
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    expect(await screen.findByText(/end date must be on or after/i)).toBeTruthy()
    expect(saveCalls()).toHaveLength(0)
    fill(/^end date/i, '2027-01-14')
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    expect(saveCalls()[0][1].p_booking.end_date).toBe('2027-01-14')
  })
})

describe('BookingEditorSheet: the amount box reads money as the expense editor does', () => {
  it('asks which of two amounts was meant, saves the tapped one, and never reads it unasked', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: RESULT, error: null })
    renderSheet()
    fill(/what did you book/i, 'Chalet')
    fill(/^amount$/i, '1,250')
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    expect(saveCalls()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: /^£1,250\.00/ }))
    expect((screen.getByLabelText(/^amount$/i) as HTMLInputElement).value).toBe('1250.00')
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    expect(saveCalls()[0][1].p_booking.amount).toBe(1250)
  })

  it('a comma decimal is saved as typed', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: RESULT, error: null })
    renderSheet()
    fill(/what did you book/i, 'Chalet')
    fill(/^amount$/i, '12,50')
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    expect(saveCalls()[0][1].p_booking.amount).toBe(12.5)
  })

  it("the trip's maker who is not an organiser cancels without being asked about linked records they could not remove", async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { ...RESULT, created: false }, error: null })
    h.role = 'participant'
    const booking = {
      id: 'b1', trip_id: 'trip-1', title: 'Chalet', vendor: null, confirmation_ref: null, booked_by: 'u1', amount: 300, currency: 'GBP', booking_date: '2027-01-10', status: 'reserved',
      cancellation_deadline: null, refundable: false, notes: null, option_id: null, place_id: null, expense_id: 'e1', timeline_event_id: 'v1', document_url: null, created_at: 'c', updated_at: 'u',
    } as Booking
    renderSheet({ booking, trip: { ...trip, created_by: 'u1' } as unknown as Trip })
    fill(/^status/i, 'cancelled')
    fireEvent.click(screen.getByRole('button', { name: /save booking/i }))
    await waitFor(() => expect(saveCalls()).toHaveLength(1))
    expect(saveCalls()[0][1].p_options).toBeNull()
    expect(screen.queryByRole('checkbox', { name: /remove the linked/i })).toBeNull()
  })
})

describe('BookingEditorSheet: deleting a booking added by mistake', () => {
  const booking = (extra: Partial<Booking> = {}) =>
    ({
      id: 'b1', trip_id: 'trip-1', title: 'Chalet', vendor: null, confirmation_ref: null, booked_by: 'u1', amount: 300, currency: 'GBP', booking_date: '2027-01-10', status: 'reserved',
      cancellation_deadline: null, refundable: false, notes: null, option_id: null, place_id: null, expense_id: null, timeline_event_id: null, document_url: null,
      created_at: 'c', updated_at: '2026-12-20T10:00:00+00:00', ...extra,
    }) as Booking
  /** The tables: the frozen-flag read, and the delete (`rows` = what the database says it removed). */
  let deletes: string[]
  const tables = (rows: { id: string }[] = [{ id: 'b1' }], frozen = false) => {
    deletes = []
    supabaseMock.from.mockImplementation((name: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settlement_snapshot: frozen ? {} : null }, error: null }) }) }),
      delete: () => ({ eq: (_column: string, id: string) => ({ select: async () => (deletes.push(`${name}:${id}`), { data: rows, error: null }) }) }),
    }))
  }
  const ask = () => fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
  const confirm = () => fireEvent.click(screen.getByRole('button', { name: /^delete booking$/i }))

  it('a new booking has no Delete', () => {
    renderSheet()
    expect(screen.queryByRole('button', { name: /^delete$/i })).toBeNull()
  })

  it('asks first and says what goes; "Keep it" writes nothing', () => {
    tables()
    renderSheet({ booking: booking({ document_url: 'u1/bookings/x.pdf' }) })
    ask()
    expect(screen.getByText(/will be deleted for everyone, with its reference and notes, and the file attached to it\. this can.t be undone/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /keep it/i }))
    expect(deletes).toEqual([])
    expect(saveCalls()).toHaveLength(0)
  })

  it('deletes the row only, records it and closes; the linked expense and plan entry stay unless ticked', async () => {
    tables()
    const onClose = renderSheet({ booking: booking({ expense_id: 'e1', timeline_event_id: 'v1' }) })
    ask()
    confirm()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(deletes).toEqual(['bookings:b1'])
    expect(saveCalls()).toHaveLength(0)
    expect(h.log).toHaveBeenCalledWith({ verb: 'booking_deleted', entity: { type: 'booking', id: 'b1', label: 'Chalet' } })
    expect(h.unmark).not.toHaveBeenCalled()
  })

  it('ticked records are removed by one save_booking call before the row goes', async () => {
    tables()
    supabaseMock.rpc.mockImplementation(async () => (expect(deletes).toEqual([]), { data: RESULT, error: null }))
    const onClose = renderSheet({ booking: booking({ expense_id: 'e1', timeline_event_id: 'v1' }) })
    ask()
    fireEvent.click(screen.getByRole('checkbox', { name: /remove the linked expense/i }))
    fireEvent.click(screen.getByRole('checkbox', { name: /remove the linked entry from the plan/i }))
    confirm()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(saveCalls()).toHaveLength(1)
    expect(saveCalls()[0][1]).toMatchObject({ p_booking: { status: 'cancelled' }, p_client_id: 'b1', p_expected_updated_at: '2026-12-20T10:00:00+00:00', p_options: { remove_expense: true, remove_event: true } })
    expect(deletes).toEqual(['bookings:b1'])
  })

  it('if that first call is refused, nothing is deleted and the sheet stays', async () => {
    tables()
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'Someone else changed this booking.', code: 'P0001', hint: 'stale' } })
    const onClose = renderSheet({ booking: booking({ timeline_event_id: 'v1' }) })
    ask()
    fireEvent.click(screen.getByRole('checkbox', { name: /remove the linked entry/i }))
    confirm()
    expect(await screen.findByText(/couldn't delete the booking/i)).toBeTruthy()
    expect(deletes).toEqual([])
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says so when the database removes no row', async () => {
    tables([])
    const onClose = renderSheet({ booking: booking() })
    ask()
    confirm()
    expect(await screen.findByText(/you don't have permission to delete this booking, or it is already gone/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    expect(h.log).not.toHaveBeenCalled()
  })

  it("the trip's maker who is not an organiser can delete, with no ticks for what they could not remove", async () => {
    tables()
    h.role = 'participant'
    const onClose = renderSheet({ booking: booking({ expense_id: 'e1', timeline_event_id: 'v1' }), trip: { ...trip, created_by: 'u1' } as unknown as Trip })
    ask()
    expect(screen.queryByRole('checkbox', { name: /remove the linked/i })).toBeNull()
    expect(screen.getByText(/anything linked to it .* stays\. an organiser can remove it/i)).toBeTruthy()
    confirm()
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(saveCalls()).toHaveLength(0)
    expect(deletes).toEqual(['bookings:b1'])
  })

  it('a site admin off the trip is offered both ticks', () => {
    tables()
    h.role = 'participant'
    h.siteRole = 'admin'
    renderSheet({ booking: booking({ expense_id: 'e1', timeline_event_id: 'v1' }) })
    ask()
    expect(screen.getAllByRole('checkbox', { name: /remove the linked/i })).toHaveLength(2)
  })

  it('a database that does not let this person delete yet says so in a sentence, and what a tick did remove', async () => {
    tables([])
    supabaseMock.rpc.mockResolvedValue({ data: RESULT, error: null })
    const onClose = renderSheet({ booking: booking({ timeline_event_id: 'v1' }) })
    ask()
    fireEvent.click(screen.getByRole('checkbox', { name: /remove the linked entry/i }))
    confirm()
    expect(await screen.findByText(/what you ticked was removed and the booking is now marked cancelled\. you don.t have permission to delete this booking/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a frozen trip keeps the expense: no tick is offered', () => {
    tables()
    renderSheet({ booking: booking({ expense_id: 'e1' }), trip: { ...trip, settlement_snapshot: {} } as unknown as Trip })
    ask()
    expect(screen.queryByRole('checkbox', { name: /remove the linked expense/i })).toBeNull()
    expect(screen.getByText(/the linked expense stays/i)).toBeTruthy()
  })

  it('clears Booked on the option when this was its only live booking', async () => {
    tables()
    h.sections = [{ id: 's1', title: 'Stay', status: 'completed', metadata: {}, options: [{ id: 'o1', title: 'Chalet', status: 'booked' }] }]
    const onClose = renderSheet({ booking: booking({ option_id: 'o1' }) })
    ask()
    confirm()
    await waitFor(() => expect(h.unmark).toHaveBeenCalledWith({ optionId: 'o1', cancelBooking: false, reopenQuestion: false }))
    expect(onClose).toHaveBeenCalled()
  })
})
