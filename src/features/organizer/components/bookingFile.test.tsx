// @vitest-environment happy-dom
// A booking's ticket or PDF, once the server can keep files (P15; mocked here), and somebody else saving the booking while it is open.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

const upload = vi.fn()
const open = vi.fn()
let available = true
vi.mock('../../../lib/queries/useBookingFile', async (orig) => ({
  ...(await orig<typeof import('../../../lib/queries/useBookingFile')>()),
  useBookingFiles: () => ({ available, upload, open }),
}))
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useParticipants: () => ({ data: [] }), useCurrentUserRow: () => ({ data: null }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/usePlanning')>()), useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useBookings')>()), useBookings: () => ({ data: [] }), useUnmarkBooked: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('../../places', () => ({ PlacePicker: () => null, PlaceChip: () => null }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { BookingEditorSheet } from './BookingEditorSheet'
import type { Trip } from '../../../types'
import type { Booking } from '../../../lib/queries/useBookings'

const trip = { id: 'trip-1', base_currency: 'GBP', start_date: '2027-01-10', end_date: '2027-01-17', settlement_snapshot: null } as unknown as Trip
const show = (booking: Booking | null = null) =>
  renderWithProviders(
    <ToastProvider>
      <BookingEditorSheet isOpen onClose={vi.fn()} trip={trip} booking={booking} />
    </ToastProvider>
  )
const pick = (file: File) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })

beforeEach(() => {
  resetSupabaseMock()
  available = true
  upload.mockReset().mockResolvedValue('u1/bookings/a.pdf')
})

describe('a ticket or PDF on a booking', () => {
  it('a file that cannot be fetched closes the tab it opened, says so, and offers another go', async () => {
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() }
    const opened = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    open.mockRejectedValueOnce(new Error("Couldn't open the file. Check your connection and try again."))
    show({ id: 'b1', trip_id: 'trip-1', title: 'Chalet', status: 'reserved', currency: 'GBP', document_url: 'u1/bookings/a.pdf' } as Booking)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/couldn't open the file/i)
    expect(tab.close).toHaveBeenCalled()
    expect(tab.location.href).toBe('')
    open.mockResolvedValueOnce('blob:x')
    fireEvent.click(screen.getByRole('button', { name: 'Try opening again' }))
    await waitFor(() => expect(tab.location.href).toBe('blob:x'))
    expect(screen.queryByRole('alert')).toBeNull()
    opened.mockRestore()
  })

  it('draws nothing while files cannot be kept', () => {
    available = false
    show()
    expect(screen.queryByText('Add a ticket or PDF')).toBeNull()
  })

  it('refuses over 3 MB, and saves the uploaded path with the booking', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: 'b', created: true, replayed: false, expense_id: null, timeline_event_id: null, updated_at: 'now' }, error: null })
    show()
    expect(screen.getByText("Everyone on the trip can open this. Don't add passports.")).toBeTruthy()
    pick(new File([new Uint8Array(3 * 1024 * 1024 + 1)], 'big.pdf', { type: 'application/pdf' }))
    expect(screen.getByRole('alert').textContent).toMatch(/over 3 MB/)
    pick(new File(['x'], 'ticket.pdf', { type: 'application/pdf' }))
    fireEvent.change(screen.getByLabelText(/what did you book/i), { target: { value: 'Train' } })
    fireEvent.click(screen.getByRole('button', { name: /add booking/i }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalled())
    expect(supabaseMock.rpc.mock.calls[0][1].p_booking.document_url).toBe('u1/bookings/a.pdf')
  })

  it('says so when somebody else saved the booking while it was open, and keeps what was typed', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'Someone else changed this booking while you were editing it. Reload it and make your change again.', code: 'P0001', hint: 'stale' } })
    show({ id: 'b1', trip_id: 'trip-1', title: 'Chalet', currency: 'GBP', status: 'reserved', amount: null, updated_at: 'then', document_url: null, expense_id: null, timeline_event_id: null, option_id: null } as unknown as Booking)
    fireEvent.change(screen.getByLabelText(/what did you book/i), { target: { value: 'Chalet 2' } })
    fireEvent.click(screen.getByRole('button', { name: /save booking/i }))
    expect(await screen.findByText(/someone else changed this booking/i)).toBeTruthy()
    expect((screen.getByLabelText(/what did you book/i) as HTMLInputElement).value).toBe('Chalet 2')
  })
})
