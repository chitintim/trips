// @vitest-environment happy-dom
// A booking somebody deletes while its editor is open: the sheet says so and closes. It never turns into "Add a booking".
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { useState, useSyncExternalStore } from 'react'

const h = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  const store = {
    rows: [] as unknown[],
    set: (rows: unknown[]) => {
      store.rows = rows
      listeners.forEach((l) => l())
    },
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
  return { store }
})
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/queries/useTrip', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/useTrip')>()), useParticipants: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/usePlanning', async (orig) => ({ ...(await orig<typeof import('../../../lib/queries/usePlanning')>()), useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useBookings', async (orig) => ({
  ...(await orig<typeof import('../../../lib/queries/useBookings')>()),
  useBookings: () => ({ data: useSyncExternalStore(h.store.subscribe, () => h.store.rows), refetch: async () => ({ isSuccess: true, data: h.store.rows }) }),
  useUnmarkBooked: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../places', () => ({ PlacePicker: () => null, PlaceChip: () => null }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { BookingEditorSheet } from './BookingEditorSheet'
import type { Trip } from '../../../types'
import type { Booking } from '../../../lib/queries/useBookings'

const trip = { id: 'trip-1', base_currency: 'GBP', start_date: '2027-01-10', end_date: '2027-01-17', settlement_snapshot: null } as unknown as Trip
const booking = (id: string, title: string) =>
  ({
    id, trip_id: 'trip-1', title, vendor: null, confirmation_ref: null, booked_by: 'u1', amount: null, currency: 'GBP', booking_date: null, status: 'reserved', cancellation_deadline: null,
    refundable: false, notes: null, option_id: 'o1', place_id: null, expense_id: null, timeline_event_id: null, document_url: null, created_at: 'c', updated_at: 'u',
  }) as Booking

const closed = vi.fn()
/** As a question's sheet and a plan item do it: the booking is looked up in the live list on every draw. */
function LookedUp() {
  const rows = useSyncExternalStore(h.store.subscribe, () => h.store.rows) as Booking[]
  const [open, setOpen] = useState(true)
  return (
    <BookingEditorSheet
      isOpen={open}
      onClose={() => {
        closed()
        setOpen(false)
      }}
      trip={trip}
      booking={rows.find((b) => b.option_id === 'o1') ?? null}
      initialOptionId={rows.some((b) => b.option_id === 'o1') ? null : 'o1'}
    />
  )
}
const show = () =>
  renderWithProviders(
    <ToastProvider>
      <LookedUp />
    </ToastProvider>
  )
const gone = () => screen.findByText('That booking was already deleted')

beforeEach(() => {
  resetSupabaseMock()
  closed.mockReset()
  h.store.set([booking('b1', 'Chalet')])
})

describe('a booking deleted while its editor is open', () => {
  it('somebody else deletes it: the sheet says so and closes, and is never "Add a booking"', async () => {
    show()
    fireEvent.change(screen.getByLabelText(/what did you book/i), { target: { value: 'Chalet (renaming)' } })
    act(() => h.store.set([]))
    expect(await gone()).toBeTruthy()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Add a booking')).toBeNull()
  })

  it('another booking for the same option does not take its place', async () => {
    show()
    act(() => h.store.set([booking('b2', 'Other chalet')]))
    expect(await gone()).toBeTruthy()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(screen.queryByDisplayValue('Other chalet')).toBeNull()
  })

  it('"already gone" on Delete: the list is read again, the sheet closes and says so', async () => {
    supabaseMock.from.mockImplementation(() => ({
      delete: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }),
    }))
    const { queryClient } = show()
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async () => h.store.set([]))
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^delete booking$/i }))
    expect(await gone()).toBeTruthy()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Add a booking')).toBeNull()
    // one message, not the refusal as well
    expect(screen.getAllByText(/already (deleted|gone)/i)).toHaveLength(1)
    expect(screen.queryByText(/couldn't delete the booking/i)).toBeNull()
  })

  it('a save refused because it was deleted keeps the sheet and what was typed, through the next reads', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { hint: 'bad_booking', message: 'This booking is not linked to a trip.' } })
    show()
    const title = () => screen.getByLabelText(/what did you book/i) as HTMLInputElement
    fireEvent.change(title(), { target: { value: 'Chalet (renaming)' } })
    fireEvent.click(screen.getByRole('button', { name: /^save booking$/i }))
    expect(await screen.findByText(/Somebody has deleted this booking.*add it again/)).toBeTruthy()
    act(() => h.store.set([]))
    expect(title().value).toBe('Chalet (renaming)')
    expect(screen.queryByText('That booking was already deleted')).toBeNull()
    expect(closed).not.toHaveBeenCalled()
  })

  it('after that, Delete still closes the sheet as for a booking already gone', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { hint: 'bad_booking', message: 'This booking is not linked to a trip.' } })
    supabaseMock.from.mockImplementation(() => ({ delete: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) }))
    show()
    fireEvent.change(screen.getByLabelText(/what did you book/i), { target: { value: 'Chalet (renaming)' } })
    fireEvent.click(screen.getByRole('button', { name: /^save booking$/i }))
    expect(await screen.findByText(/Somebody has deleted this booking/)).toBeTruthy()
    act(() => h.store.set([]))
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^delete booking$/i }))
    expect(await gone()).toBeTruthy()
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(1))
  })

  it('your own delete does not claim it was already deleted', async () => {
    supabaseMock.from.mockImplementation(() => ({
      delete: () => ({ eq: () => ({ select: async () => (act(() => h.store.set([])), { data: [{ id: 'b1' }], error: null }) }) }),
    }))
    show()
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }))
    fireEvent.click(screen.getByRole('button', { name: /^delete booking$/i }))
    expect(await screen.findByText('Booking deleted')).toBeTruthy()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('That booking was already deleted')).toBeNull()
  })
})
