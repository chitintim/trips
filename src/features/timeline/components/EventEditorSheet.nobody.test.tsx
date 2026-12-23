// @vitest-environment happy-dom
/** An event with an empty list of people costs like one for everyone, so it is not saved while no name is ticked. */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { EventEditorSheet } from './EventEditorSheet'
import type { TimelineEvent, Trip } from '../../../types'

const update = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => {
  const user = { id: 'u1' }
  return { useAuth: () => ({ user }) }
})
vi.mock('../../../hooks/useTripPermissions', () => ({ useTripPermissions: () => ({ canManageTrip: true, isLoading: false }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => ({ data: [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }, { user_id: 'u2', user: { id: 'u2', full_name: 'Bea' } }] }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({
  useCreateTimelineEvent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTimelineEvent: () => ({ mutateAsync: update, isPending: false }),
  useDeleteTimelineEvent: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const event = { id: 'ev1', title: 'Dinner', category: 'dining', event_date: '2026-03-02', all_day: true, participant_ids: ['u2'], metadata: null } as unknown as TimelineEvent

describe("an event's Who's this for?", () => {
  afterEach(cleanup)
  it('is not saved with every name unticked', async () => {
    renderWithProviders(
      <ToastProvider>
        <EventEditorSheet isOpen onClose={() => {}} trip={trip} event={event} />
      </ToastProvider>
    )
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Bea' }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /save/i })))
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByText("Choose who it's for")).toBeTruthy()
  })
})
