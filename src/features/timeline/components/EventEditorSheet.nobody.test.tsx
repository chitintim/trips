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
vi.mock('../../../lib/queries/useTrip', () => ({ useAllParticipants: () => ({ data: [{ user_id: 'gone', active: false, user: { id: 'gone', full_name: 'Gus' } }] }), useParticipants: () => ({ data: [{ user_id: 'u1', user: { id: 'u1', full_name: 'Alex' } }, { user_id: 'u2', user: { id: 'u2', full_name: 'Bea' } }] }) }))
vi.mock('../../../lib/queries/useTimeline', () => ({
  useCreateTimelineEvent: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTimelineEvent: () => ({ mutateAsync: update, isPending: false }),
  useDeleteTimelineEvent: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))

const trip = { id: 't1', base_currency: 'GBP', start_date: '2026-03-01', end_date: '2026-03-10' } as unknown as Trip
const event = { id: 'ev1', title: 'Dinner', category: 'dining', event_date: '2026-03-02', all_day: true, participant_ids: ['u2'], metadata: null } as unknown as TimelineEvent

const show = async (participant_ids: string[]) => {
  update.mockReset()
  renderWithProviders(
    <ToastProvider>
      <EventEditorSheet isOpen onClose={() => {}} trip={trip} event={{ ...event, participant_ids }} />
    </ToastProvider>
  )
  await act(async () => {})
}
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

describe("an event's Who's this for?", () => {
  afterEach(cleanup)
  it('shows someone who has left, ticked, and ticking everyone else does not drop them', async () => {
    await show(['gone', 'u1'])
    await press('Bea')
    await press(/save/i)
    expect(update.mock.calls[0][0].update.participant_ids).toEqual(['gone', 'u1', 'u2'])
  })
  it('removes them only when unticked', async () => {
    await show(['gone', 'u1'])
    await press(/Gus \(left the trip\)/)
    await press(/save/i)
    expect(update.mock.calls[0][0].update.participant_ids).toEqual(['u1'])
  })
  it('an event already stored with no list of names can still have its title changed, the list untouched', async () => {
    await show([])
    fireEvent.change(screen.getByDisplayValue('Dinner'), { target: { value: 'Supper' } })
    await press(/save/i)
    expect(update.mock.calls[0][0].update).not.toHaveProperty('participant_ids')
  })
  it('is not saved with every name unticked', async () => {
    update.mockReset()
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
