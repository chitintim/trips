// @vitest-environment happy-dom
// A booking delete that loses the connection (review 191 S1): the error is said at once and the sheet stays usable. Nothing waits for the list to be read again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { onlineManager } from '@tanstack/react-query'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useParticipants: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/usePlanning')>()), useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useBookings')>()), useUnmarkBooked: () => ({ mutateAsync: vi.fn(), isPending: false }) }))
vi.mock('../../places', () => ({ PlacePicker: () => null, PlaceChip: () => null }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { useBookings, type Booking } from '../../../lib/queries/useBookings'
import { BookingEditorSheet } from './BookingEditorSheet'
import type { Trip } from '../../../types'

const trip = { id: 'trip-1', base_currency: 'GBP', start_date: '2027-01-10', end_date: '2027-01-17', settlement_snapshot: null } as unknown as Trip
const chalet = {
  id: 'b1', trip_id: 'trip-1', title: 'Chalet', vendor: null, confirmation_ref: null, booked_by: 'u1', amount: null, currency: 'GBP', booking_date: null, status: 'reserved', cancellation_deadline: null,
  refundable: false, notes: null, option_id: null, place_id: null, expense_id: null, timeline_event_id: null, document_url: null, created_at: 'c', updated_at: 'u',
} as Booking

/** The list is answered once; after that `later` says what a read gets. */
function serve(later: () => Promise<unknown>, remove: () => Promise<unknown>) {
  let reads = 0
  const read = () => (reads++ === 0 ? Promise.resolve({ data: [chalet], error: null }) : later())
  const list = { eq: () => list, order: () => list, range: () => read() }
  supabaseMock.from.mockImplementation(() => ({ select: () => list, delete: () => ({ eq: () => ({ select: remove }) }) }))
}

const closed = vi.fn()
function Held() {
  const { data } = useBookings('trip-1')
  return data ? <BookingEditorSheet isOpen onClose={closed} trip={trip} booking={chalet} /> : null
}
const deleteIt = async () => {
  renderWithProviders(
    <ToastProvider>
      <Held />
    </ToastProvider>
  )
  fireEvent.click(await screen.findByRole('button', { name: /^delete$/i }))
  fireEvent.click(screen.getByRole('button', { name: /^delete booking$/i }))
}
const usable = async () => {
  expect(await screen.findByText("Couldn't delete the booking")).toBeTruthy()
  await waitFor(() => expect((screen.getByRole('button', { name: /^keep it$/i }) as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: /^keep it$/i }))
  await waitFor(() => expect(screen.queryByRole('button', { name: /^keep it$/i })).toBeNull())
  expect((screen.getByRole('button', { name: /^delete$/i }) as HTMLButtonElement).disabled).toBe(false)
}
const lost = { data: null, error: { message: 'TypeError: Failed to fetch' } }

beforeEach(() => {
  resetSupabaseMock()
  closed.mockReset()
})
afterEach(() => onlineManager.setOnline(true))

describe('a booking delete that loses the connection', () => {
  it('the signal drops during the request: said at once, and the sheet is usable while still offline', async () => {
    serve(
      async () => lost,
      async () => {
        onlineManager.setOnline(false)
        return lost
      }
    )
    await deleteIt()
    await usable()
  })

  it('the signal is back but the list is slow to read: the error does not wait for it', async () => {
    serve(
      () => new Promise(() => undefined),
      async () => lost
    )
    await deleteIt()
    await usable()
  })
})
