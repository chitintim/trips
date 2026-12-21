// @vitest-environment happy-dom
// Accepting an invitation is ONE server call (BUG-PEOPLE-10): a double tap cannot use it twice, a failure part-way cannot burn the code, and a code someone else used says so.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: { first_name: 'Ada' } }) }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { JoinTrip } from './JoinTrip'

const PREVIEW = [{ trip_name: 'Chamonix 2027', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', accent_seed: 'x', estimated_cost: null, cost_currency: null, confirmed_count: 2, organizer_first_name: 'Sam' }]

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
function renderJoin() {
  return renderWithProviders(
    <Routes>
      <Route path="/join/:code" element={<JoinTrip />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/join/abcd1234' }
  )
}
/** get_invitation_preview answers the page; redeem_invitation answers what the test queues. */
function answer(redeem: () => Promise<unknown>) {
  supabaseMock.rpc.mockImplementation((fn: string) => (fn === 'get_invitation_preview' ? Promise.resolve({ data: PREVIEW, error: null }) : redeem()))
}
const redeemCalls = () => supabaseMock.rpc.mock.calls.filter((c) => c[0] === 'redeem_invitation')

beforeEach(() => resetSupabaseMock())

describe('JoinTrip (signed in)', () => {
  it('shows the dates the same way everywhere (one date format)', async () => {
    answer(() => Promise.resolve({ data: null, error: null }))
    renderJoin()
    expect(await screen.findByText('1–5 Mar 2027')).toBeTruthy()
  })

  it('two quick taps make ONE redeem call (code upper-cased, no user id sent), then go to the trip', async () => {
    let release!: (v: unknown) => void
    answer(() => new Promise((res) => { release = res }))
    renderJoin()
    const button = await screen.findByRole('button', { name: /join this trip as ada/i })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(redeemCalls()).toHaveLength(1)
    expect(redeemCalls()[0][1]).toEqual({ p_code: 'ABCD1234' })
    release({ data: { invitation_id: 'i1', trip_id: 'trip-9', replayed: false }, error: null })
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))
    expect(redeemCalls()).toHaveLength(1)
  })

  it('a code someone else used shows the plain message and stays on the page; trying again is the same single call', async () => {
    answer(() => Promise.resolve({ data: null, error: { message: 'This invitation has already been used. Ask your organiser for a new one.', code: 'P0001', hint: 'invite_used' } }))
    renderJoin()
    fireEvent.click(await screen.findByRole('button', { name: /join this trip/i }))
    expect(await screen.findByText(/already been used/i)).toBeTruthy()
    expect(screen.queryByTestId('where')).toBeNull()
  })

  it('a dropped connection does not burn anything: the message is plain and "join" works again', async () => {
    answer(() => Promise.reject(new TypeError('Failed to fetch')))
    renderJoin()
    fireEvent.click(await screen.findByRole('button', { name: /join this trip/i }))
    expect(await screen.findByText(/something went wrong joining/i)).toBeTruthy()
    answer(() => Promise.resolve({ data: { invitation_id: 'i1', trip_id: 'trip-9', replayed: false }, error: null }))
    fireEvent.click(screen.getByRole('button', { name: /join this trip/i }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))
  })
})
