// @vitest-environment happy-dom
/**
 * The dashboard list is ONE call (`my_dashboard`), the trip cards load nothing of their own, and a database without the function falls back to the old reads (W3-D, FE-2).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor, screen } from '@testing-library/react'

vi.mock('../supabase', async () => (await import('../../test/supabaseMock')).supabaseModule())
vi.mock('../reportError', () => ({ reportError: vi.fn() }))

import { supabaseMock, resetSupabaseMock } from '../../test/supabaseMock'
import { renderHookWithProviders, renderWithProviders } from '../../test/renderWithProviders'
import { useTrips, tripFromDashboardRow, type DashboardRow } from './useTrip'
import { TripCard } from '../../features/dashboard/components/TripCard'
import { orderDashboardTrips } from '../../features/dashboard/lib/landing'

const trip = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: `Trip ${id}`, location: 'Lisbon', start_date: '2027-03-01', end_date: '2027-03-05', status: 'booking_details', created_by: 'u1', is_public: false, confirmation_enabled: true, confirmation_deadline: null, capacity_limit: 8, ...extra }) as never
const row = (id: string, extra: Partial<DashboardRow> = {}): DashboardRow => ({ trip: trip(id), is_member: true, my_role: 'participant', going: 3, invited: 2, participant_count: 5, capacity: 8, attention: 0, ...extra })

beforeEach(() => resetSupabaseMock())

describe('useTrips', () => {
  it('lists every trip with its counts and "needs you" count from one call, and reads no table', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: [row('a', { attention: 2 }), row('b', { is_member: false, my_role: null, attention: 0 })], error: null })
    const { result } = renderHookWithProviders(() => useTrips())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(supabaseMock.rpc).toHaveBeenCalledTimes(1)
    expect(supabaseMock.rpc).toHaveBeenCalledWith('my_dashboard', {})
    expect(supabaseMock.from).not.toHaveBeenCalled()
    expect(result.current.data?.map((t) => [t.id, t.confirmed_count, t.participant_count, t.invited_count, t.is_member, t.my_role, t.attention_count])).toEqual([
      ['a', 3, 5, 2, true, 'participant', 2],
      ['b', 3, 5, 2, false, null, 0],
    ])
  })

  it('shows an error (not an empty list) when the call fails for another reason', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'permission denied', code: '42501' } })
    const { result } = renderHookWithProviders(() => useTrips())
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(supabaseMock.from).not.toHaveBeenCalled()
  })

  it('falls back to the old reads when the database does not have my_dashboard yet', async () => {
    supabaseMock.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Could not find the function public.my_dashboard without parameters in the schema cache', code: 'PGRST202' } })
    const reads: string[] = []
    supabaseMock.from.mockImplementation((table: string) => {
      reads.push(table)
      const result = table === 'trips' ? { data: [trip('a')], error: null } : { data: [], error: null, count: 4 }
      const chain: Record<string, unknown> = {}
      for (const m of ['select', 'order', 'eq']) chain[m] = () => chain
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res)
      return chain
    })
    const { result } = renderHookWithProviders(() => useTrips())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(reads).toContain('trips')
    expect(result.current.data?.[0]).toMatchObject({ id: 'a', confirmed_count: 4, participant_count: 4, is_member: false })
    expect(result.current.data?.[0].attention_count).toBeUndefined()
  })
})

describe('TripCard', () => {
  it('says "Needs you" when the database counted something and loads nothing itself', () => {
    renderWithProviders(<TripCard trip={tripFromDashboardRow(row('a', { attention: 3 }))} />)
    expect(screen.getByText('Needs you')).toBeTruthy()
    expect(supabaseMock.from).not.toHaveBeenCalled()
    expect(supabaseMock.rpc).not.toHaveBeenCalled()
  })

  it('shows no badge at zero, or when the count is not known', () => {
    const { unmount } = renderWithProviders(<TripCard trip={tripFromDashboardRow(row('a', { attention: 0 }))} />)
    expect(screen.queryByText('Needs you')).toBeNull()
    unmount()
    renderWithProviders(<TripCard trip={{ ...tripFromDashboardRow(row('b')), attention_count: undefined }} />)
    expect(screen.queryByText('Needs you')).toBeNull()
  })
})

describe('dashboard order', () => {
  it('puts trips that need the person first, using the count from the list', () => {
    const rows = [tripFromDashboardRow(row('later', { attention: 0 })), tripFromDashboardRow({ ...row('needs', { attention: 1 }), trip: trip('needs', { start_date: '2027-06-01', end_date: '2027-06-03' }) })]
    const ordered = orderDashboardTrips(rows, Object.fromEntries(rows.map((t) => [t.id, t.attention_count ?? 0])), '2027-01-01')
    expect(ordered.active.map((t) => t.id)).toEqual(['needs', 'later'])
  })
})
