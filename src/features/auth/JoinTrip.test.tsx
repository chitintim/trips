// @vitest-environment happy-dom
// Accepting an invitation is ONE server call that uses the code (BUG-PEOPLE-10): an organiser's trip link joins through join_trip_via_link; a personal code is
// used by redeem_invitation after the first call says, without writing anything, that it is not a link. A double tap cannot use a code twice, a failure part-way
// cannot burn it, and the old three-step calls are never made.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'

vi.mock('../../lib/supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../../lib/reportError', () => ({ reportError: vi.fn() }))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { access_token: 't' } }) }))
vi.mock('../../lib/queries', () => ({ useCurrentUserRow: () => ({ data: { first_name: 'Ada' } }) }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderWithProviders } from '../../test/renderWithProviders'
import { JoinTrip } from './JoinTrip'
import { clearPendingSignup, storePendingSignup } from './lib/finalizeSignup'

const PREVIEW = [{ trip_name: 'Chamonix 2027', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', accent_seed: 'x', estimated_cost: null, cost_currency: null, confirmed_count: 2, organizer_first_name: 'Sam' }]
const NOT_A_LINK = { data: null, error: { message: 'This is a personal invitation code, not a trip link', code: '22023', hint: 'not_a_link' } }
const REDEEMED = { data: { invitation_id: 'i1', trip_id: 'trip-9', replayed: false }, error: null }

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>
}
const page = (route = '/join/abcd1234') =>
  renderWithProviders(
    <Routes>
      <Route path="/join/:code" element={<JoinTrip />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route }
  )

/** get_invitation_preview answers the page; the two accept calls answer what the test gives. */
function answer({ link, redeem }: { link: () => Promise<unknown>; redeem?: () => Promise<unknown> }) {
  supabaseMock.rpc.mockImplementation((fn: string) => {
    if (fn === 'get_invitation_preview') return Promise.resolve({ data: PREVIEW, error: null })
    if (fn === 'join_trip_via_link') return link()
    if (fn === 'redeem_invitation') return (redeem ?? (() => Promise.resolve({ data: null, error: null })))()
    return Promise.resolve({ data: null, error: null })
  })
}
const calls = (fn: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === fn)
const names = () => supabaseMock.rpc.mock.calls.map((c) => c[0]).filter((n) => n !== 'get_invitation_preview')
const join = async () => fireEvent.click(await screen.findByRole('button', { name: /join this trip/i }))
const atTrip = () => waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/trip-9'))

// no localStorage here: an in-memory one for the pending sign-up
const kept = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k), clear: () => kept.clear() })

beforeEach(() => {
  resetSupabaseMock()
  clearPendingSignup()
})

describe('JoinTrip (signed in)', () => {
  it('shows the dates the same way everywhere (one date format)', async () => {
    answer({ link: () => Promise.resolve(NOT_A_LINK) })
    page()
    expect(await screen.findByText('1–5 Mar 2027')).toBeTruthy()
  })

  it('an organiser link: one call joins (code upper-cased, no user id sent), then go to the trip', async () => {
    answer({ link: () => Promise.resolve({ data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }) })
    page('/join/abc123')
    await join()
    await atTrip()
    expect(names()).toEqual(['join_trip_via_link'])
    expect(calls('join_trip_via_link')[0][1]).toEqual({ p_code: 'ABC123' })
  })

  it('a personal code: the link call writes nothing and redeem_invitation uses the code once, even on two quick taps', async () => {
    let release!: (v: unknown) => void
    answer({ link: () => Promise.resolve(NOT_A_LINK), redeem: () => new Promise((res) => { release = res }) })
    page()
    const button = await screen.findByRole('button', { name: /join this trip as ada/i })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(calls('redeem_invitation')).toHaveLength(1))
    release(REDEEMED)
    await atTrip()
    expect(names()).toEqual(['join_trip_via_link', 'redeem_invitation'])
  })

  it('someone already on the trip is told so and gets a button to open it, not "Join"', async () => {
    answer({ link: () => Promise.resolve(NOT_A_LINK) })
    supabaseMock.from.mockImplementation(() => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq']) q[m] = () => q
      q.limit = () => Promise.resolve({ data: [{ user_id: 'u1' }], error: null })
      return q as never
    })
    page()
    expect(await screen.findByText("You're already on this trip.")).toBeTruthy()
    expect(screen.queryByRole('button', { name: /join this trip/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open the trip' }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/x'))
    expect(names()).toEqual([])
  })

  // review 122, SHOULD-FIX 2: whoever sends a link must not be able to put somebody on a trip with one click
  it('a link with ?auto=1 alone joins nothing: the button is there to tap', async () => {
    answer({ link: () => Promise.resolve({ data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }) })
    page('/join/abc123?auto=1')
    expect(await screen.findByRole('button', { name: /join this trip/i })).toBeTruthy()
    expect(names()).toEqual([])
  })

  it('nor when the sign-up kept on this device was for another code', async () => {
    storePendingSignup({ invitationId: 'i1', code: 'OTHER999', firstName: 'Ada', lastName: 'L', tripId: null, avatarData: null })
    answer({ link: () => Promise.resolve({ data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }) })
    page('/join/abc123?auto=1')
    expect(await screen.findByRole('button', { name: /join this trip/i })).toBeTruthy()
    expect(names()).toEqual([])
  })

  it('joins at once with ?auto=1 when the sign-up kept on this device used this code', async () => {
    storePendingSignup({ invitationId: 'i1', code: 'ABC123', firstName: 'Ada', lastName: 'L', tripId: null, avatarData: null })
    answer({ link: () => Promise.resolve({ data: { trip_id: 'trip-9', joined: true, already_member: false }, error: null }) })
    page('/join/abc123?auto=1')
    await atTrip()
    expect(calls('join_trip_via_link')).toHaveLength(1)
  })

  it('a code someone else used shows the plain message and stays on the page', async () => {
    answer({ link: () => Promise.resolve(NOT_A_LINK), redeem: () => Promise.resolve({ data: null, error: { message: 'This invitation has already been used. Ask your organiser for a new one.', code: 'P0001', hint: 'invite_used' } }) })
    page()
    await join()
    expect(await screen.findByText(/already been used/i)).toBeTruthy()
    expect(screen.queryByTestId('where')).toBeNull()
  })

  it('a refused link says why in plain words and the personal-code call is not tried', async () => {
    answer({ link: () => Promise.resolve({ data: null, error: { message: 'x', code: '42501', hint: 'removed' } }) })
    page()
    await join()
    expect(await screen.findByText(/took you off this trip/)).toBeTruthy()
    expect(names()).toEqual(['join_trip_via_link'])
  })

  it('a dropped connection does not burn anything: the message is plain and "join" works again', async () => {
    answer({ link: () => Promise.reject(new TypeError('Failed to fetch')) })
    page()
    await join()
    expect(await screen.findByText(/couldn't join/i)).toBeTruthy()
    expect(names()).toEqual(['join_trip_via_link'])
    answer({ link: () => Promise.resolve(NOT_A_LINK), redeem: () => Promise.resolve(REDEEMED) })
    await join()
    await atTrip()
  })
})
