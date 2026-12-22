// @vitest-environment happy-dom
// "Put it on the plan" twice (a double tap, LIVE-UX-01 / BUG-PLAN-08) makes ONE call to the server and one entry; a repeat that does get through is answered with the entry that exists.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useLocation } from 'react-router-dom'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../organizer/lib/activity', () => ({ useTripActivityLog: () => vi.fn() }))
vi.mock('../../../lib/reportError', () => ({ reportError: vi.fn() }))

import { supabaseMock, resetSupabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { ToastProvider } from '../../../components/ui'
import { PutOnPlanSheet } from './PutOnPlanSheet'
import type { Trip } from '../../../types'

const trip = { id: 'trip-1', start_date: '2027-01-10', end_date: '2027-01-17' } as unknown as Trip
const target = { optionId: 'opt-1', title: 'Ski school', category: 'activity' }

function Location() {
  const l = useLocation()
  return <span data-testid="location">{l.pathname + l.search}</span>
}

function renderSheet(onClose = vi.fn()) {
  renderWithProviders(
    <ToastProvider>
      <PutOnPlanSheet isOpen onClose={onClose} trip={trip} target={target} />
      <Location />
    </ToastProvider>
  )
  return onClose
}

beforeEach(() => resetSupabaseMock())

describe('PutOnPlanSheet', () => {
  it('two quick taps send ONE put_on_plan call, carrying one id', async () => {
    let release!: (v: unknown) => void
    supabaseMock.rpc.mockReturnValue(new Promise((res) => { release = res }))
    const onClose = renderSheet()
    const button = screen.getByRole('button', { name: /put it on the plan/i })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    const [fn, args] = supabaseMock.rpc.mock.calls[0]
    expect(fn).toBe('put_on_plan')
    expect(args).toMatchObject({ p_option_id: 'opt-1', p_event: { title: 'Ski school', event_date: '2027-01-10', all_day: true, start_time: null } })
    expect(args.p_client_id).toMatch(/^[0-9a-f-]{36}$/)
    release({ data: { id: args.p_client_id, created: true, replayed: false }, error: null })
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
  })

  it('when the server says it was already on the plan, the sheet says so and offers to view it', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: { id: 'existing', created: false, replayed: true }, error: null })
    const onClose = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: /put it on the plan/i }))
    expect(await screen.findByText(/already on the plan/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /put it on the plan/i })).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /view on the plan/i }))
    expect(onClose).toHaveBeenCalled()
    expect(screen.getByTestId('location').textContent).toBe('/trip-1?open=item:existing')
  })

  it('an entry that is already in the loaded plan is shown at once, with no server call', async () => {
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order']) chain[m] = () => chain
    chain.range = async () => ({ data: [{ id: 'ev-9', source_option_id: 'opt-1', event_date: '2027-01-12' }], error: null })
    supabaseMock.from.mockImplementation(() => chain)
    renderSheet()
    expect(await screen.findByRole('button', { name: /view on the plan/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /put it on the plan/i })).toBeNull()
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
  })

  it('a refusal keeps the sheet open, says why, and a retry sends the SAME id', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Only an organiser can change the plan.', code: '42501', hint: 'not_organizer' } })
    const onClose = renderSheet()
    fireEvent.click(screen.getByRole('button', { name: /put it on the plan/i }))
    expect(await screen.findByText(/only an organiser/i)).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    supabaseMock.rpc.mockResolvedValueOnce({ data: { id: 'x', created: true, replayed: false }, error: null })
    fireEvent.click(screen.getByRole('button', { name: /put it on the plan/i }))
    await waitFor(() => expect(supabaseMock.rpc).toHaveBeenCalledTimes(2))
    expect(supabaseMock.rpc.mock.calls[1][1].p_client_id).toBe(supabaseMock.rpc.mock.calls[0][1].p_client_id)
  })
})
