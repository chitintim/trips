// @vitest-environment happy-dom
/** "No trips yet" is only for somebody who has none at all, not for one whose trips are all archived or hidden. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'

const trips = vi.fn()
vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', async (actual) => ({ ...(await actual<typeof import('../../../lib/queries/useTrip')>()), useTrips: () => ({ data: trips(), isLoading: false }) }))
vi.mock('./TripCard', () => ({ TripCard: ({ trip }: { trip: { name: string } }) => <p>{trip.name}</p> }))
vi.mock('./CreateTripWizard', () => ({ CreateTripWizard: () => null }))
vi.mock('./LandingRedirectPrompt', () => ({ LandingRedirectPrompt: () => null }))

import { renderWithProviders } from '../../../test/renderWithProviders'
import { MemberDashboard } from './MemberDashboard'
import { ToastProvider } from '../../../components/ui'

const show = () => renderWithProviders(
  <ToastProvider>
    <MemberDashboard />
  </ToastProvider>
)

const trip = (extra: object) => ({ id: 't', name: 'Harbour', start_date: '2027-01-01', end_date: '2027-01-05', is_member: true, my_role: 'participant', ...extra })
afterEach(cleanup)

describe('MemberDashboard with nothing current', () => {
  it('invites a first trip only when there are none at all', () => {
    trips.mockReturnValue([])
    show()
    expect(screen.getByText('No trips yet')).toBeTruthy()
  })

  it.each([
    ['archived', { archived_at: '2026-01-01T00:00:00Z' }, /Archived \(1\)/],
    ['hidden', { hidden: true }, /Hidden from your list \(1\)/],
  ])('says so when the only trip is %s, and shows it on request', (_name, extra, section) => {
    trips.mockReturnValue([trip(extra)])
    show()
    expect(screen.getByText('No current trips')).toBeTruthy()
    expect(screen.queryByText('No trips yet')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: section }))
    expect(screen.getByText('Harbour')).toBeTruthy()
  })
})
