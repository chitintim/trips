// @vitest-environment happy-dom
// A sign-up from this device whose answer was lost: /join asks again instead of only saying the link is not valid.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { access_token: 't' } }) }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: null }) }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { JoinTrip } from './JoinTrip'
import { readPendingSignup, storePendingSignup } from './lib/finalizeSignup'

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
const page = () =>
  renderWithProviders(
    <Routes>
      <Route path="/join/:code" element={<JoinTrip />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/join/abcd1234' }
  )

beforeEach(() => {
  resetSupabaseMock()
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  supabaseMock.rpc.mockImplementation((fn: string) => {
    if (fn === 'get_invitation_preview') return Promise.resolve({ data: [], error: null })
    if (fn === 'join_trip_via_link') return Promise.resolve({ data: { trip_id: 'trip-9' }, error: null })
    return Promise.resolve({ data: null, error: null })
  })
})

describe('JoinTrip with a used code', () => {
  it('goes to the trip when this device was signing up with that code', async () => {
    storePendingSignup({ invitationId: 'i1', code: 'ABCD1234', tripId: 'trip-9', firstName: 'A', lastName: 'B', avatarData: null })
    page()
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))
    expect(readPendingSignup()).toBeNull()
  })

  it('uses nothing up for a code this device was not signing up with', async () => {
    page()
    expect(await screen.findByText(/isn't valid/)).toBeTruthy()
    expect(supabaseMock.rpc.mock.calls.map((c) => c[0])).toEqual(['get_invitation_preview'])
  })
})
