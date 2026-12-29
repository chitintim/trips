// @vitest-environment happy-dom
// The organiser's invite-link panel: makes a link through create_trip_invitation, shows the address built by appPath, and switches a link off through revoke_invitation.
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../components/ui', async () => {
  const actual = await vi.importActual<typeof import('../../../components/ui')>('../../../components/ui')
  return { ...actual, useToast: () => ({ showToast: vi.fn() }) }
})

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { InviteLinkPanel } from './InviteLinkPanel'

const live = (over = {}) => ({
  id: 'inv-1', code: 'ABCDEF123456', created_by: 'u1', created_by_name: 'Sam', created_at: '2027-03-01T10:00:00Z', expires_at: '2027-03-15T10:00:00Z',
  max_uses: 30, current_uses: 2, revoked_at: null, multi_use: true, state: 'live', ...over,
})

beforeEach(() => resetSupabaseMock())

describe('InviteLinkPanel', () => {
  it('offers to make a link when the trip has none, and makes it through create_trip_invitation', async () => {
    let links: unknown[] = []
    supabaseMock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'list_trip_invitations') return { data: links, error: null }
      if (fn === 'create_trip_invitation') {
        links = [live()]
        return { data: [{ invitation_id: 'inv-1', code: 'ABCDEF123456', expires_at: '2027-03-15T10:00:00Z', max_uses: 30 }], error: null }
      }
      return { data: null, error: null }
    })
    renderWithProviders(<InviteLinkPanel tripId="trip-1" tripName="Sicily" inviterName="Sam" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make an invite link' }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledWith('create_trip_invitation', { p_trip_id: 'trip-1', p_max_uses: 30, p_days: 14 }))
    expect((await screen.findByTestId('invite-link-url')).textContent).toBe(`${window.location.origin}/join/ABCDEF123456`)
    expect(screen.getByText(/2 people have joined \(up to 30\)/)).toBeTruthy()
  })

  it('shows a live link with copy, and switches it off through revoke_invitation', async () => {
    supabaseMock.rpc.mockImplementation(async (fn: string) => (fn === 'list_trip_invitations' ? { data: [live()], error: null } : { data: null, error: null }))
    renderWithProviders(<InviteLinkPanel tripId="trip-1" tripName="Sicily" />)
    expect(await screen.findByRole('button', { name: 'Copy link' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Switch this link off' }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledWith('revoke_invitation', { p_id: 'inv-1' }))
  })

  it('lists links that no longer work without a switch-off button', async () => {
    supabaseMock.rpc.mockImplementation(async () => ({ data: [live({ id: 'inv-2', state: 'revoked', revoked_at: '2027-03-02T10:00:00Z' })], error: null }))
    renderWithProviders(<InviteLinkPanel tripId="trip-1" tripName="Sicily" />)
    expect(await screen.findByRole('button', { name: 'Make an invite link' })).toBeTruthy()
    expect(screen.getByText(/Other links \(1\)/)).toBeTruthy()
  })
})
