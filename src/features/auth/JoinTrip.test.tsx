// @vitest-environment happy-dom
// The join page: a trip link joins through join_trip_via_link; a personal code falls back to the three-step flow; a refusal is shown in plain words.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: { first_name: 'Ada' } }) }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { JoinTrip } from './JoinTrip'
import { NOT_A_LINK_MESSAGE } from '../people/lib/inviteLink'

const preview = { trip_name: 'Sicily', location: 'Palermo', start_date: '2027-05-01', end_date: '2027-05-08', accent_seed: 'x', estimated_cost: null, cost_currency: null, confirmed_count: 3, organizer_first_name: 'Sam' }

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
const page = (route: string) =>
  renderWithProviders(
    <Routes>
      <Route path="/join/:code" element={<JoinTrip />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route }
  )

beforeEach(() => resetSupabaseMock())

describe('JoinTrip (signed in)', () => {
  it('joins an organiser link with one call and goes to the trip', async () => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_invitation_preview') return { data: [preview], error: null }
      if (fn === 'join_trip_via_link') return { data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }
      return { data: null, error: null }
    })
    page('/join/abc123')
    fireEvent.click(await screen.findByRole('button', { name: /Join this trip/ }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))
    expect(supabaseMock.rpc).toHaveBeenCalledWith('join_trip_via_link', { p_code: 'ABC123' })
    expect(supabaseMock.rpc).not.toHaveBeenCalledWith('mark_invitation_used', expect.anything())
  })

  it('joins at once with ?auto=1', async () => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_invitation_preview') return { data: [preview], error: null }
      if (fn === 'join_trip_via_link') return { data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }
      return { data: null, error: null }
    })
    page('/join/abc123?auto=1')
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))
    expect(supabaseMock.rpc.mock.calls.filter((c) => c[0] === 'join_trip_via_link')).toHaveLength(1)
  })

  it("shows the database's refusal in plain words and does not try the old steps", async () => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_invitation_preview') return { data: [preview], error: null }
      if (fn === 'join_trip_via_link') return { data: null, error: { message: 'An organiser took you off this trip. Ask them to add you back.' } }
      return { data: null, error: null }
    })
    page('/join/abc123')
    fireEvent.click(await screen.findByRole('button', { name: /Join this trip/ }))
    expect(await screen.findByText(/took you off this trip/)).toBeTruthy()
    expect(supabaseMock.rpc).not.toHaveBeenCalledWith('validate_invitation_code', expect.anything())
  })

  it('falls back to the personal-code steps when the code is not a trip link', async () => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_invitation_preview') return { data: [preview], error: null }
      if (fn === 'join_trip_via_link') return { data: null, error: { message: NOT_A_LINK_MESSAGE } }
      if (fn === 'validate_invitation_code') return { data: [{ invitation_id: 'inv-1', is_valid: true, reason: 'valid', trip_id: 'trip-7' }], error: null }
      if (fn === 'mark_invitation_used') return { data: true, error: null }
      if (fn === 'assign_user_to_trip') return { data: true, error: null }
      return { data: null, error: null }
    })
    page('/join/abc123')
    fireEvent.click(await screen.findByRole('button', { name: /Join this trip/ }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-7'))
    expect(supabaseMock.rpc).toHaveBeenCalledWith('mark_invitation_used', { p_invitation_id: 'inv-1', p_user_id: 'me' })
  })
})
