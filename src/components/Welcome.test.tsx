// @vitest-environment happy-dom
import { screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/supabase', async () => (await import('../test/supabaseMock')).supabaseModule())
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))

import { supabaseMock } from '../test/supabaseMock'
import { renderWithProviders } from '../test/renderWithProviders'
import { Welcome } from './Welcome'

describe('the welcome screen', () => {
  it('shows the people on the trip now, without yourself, names nobody by an address, and survives a person it cannot read', async () => {
    const asked: Array<[string, unknown, unknown?]> = []
    supabaseMock.from.mockImplementation((table: string) => {
      const rows =
        table === 'trips'
          ? { id: 't1', name: 'Alps', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05' }
          : [
              { user_id: 'a', user: { id: 'a', first_name: 'Ada', full_name: 'Ada Byron' } },
              { user_id: 'b', user: { id: 'b', first_name: null, full_name: null } },
              { user_id: 'c', user: null },
            ]
      const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok), single: async () => ({ data: rows, error: null }) }
      for (const m of ['select', 'eq', 'neq', 'limit']) {
        chain[m] = (...args: unknown[]) => {
          if (table === 'trip_participants') asked.push([m, args[0], args[1]])
          return chain
        }
      }
      return chain as never
    })
    renderWithProviders(<Welcome firstName="Me" tripId="t1" onContinue={() => {}} />)
    expect(await screen.findByText('Ada')).toBeTruthy()
    expect(screen.getByText('Someone')).toBeTruthy()
    expect(asked).toContainEqual(['eq', 'active', true])
    expect(asked).toContainEqual(['neq', 'user_id', 'me'])
    expect(String(asked[0][1])).not.toContain('email')
  })

  it('does not show placeholder dates while the group is still choosing them', async () => {
    supabaseMock.from.mockImplementation((table: string) => {
      const rows = table === 'trips' ? { id: 't1', name: 'Alps', location: 'France', start_date: '2027-03-01', end_date: '2027-03-05', chase_settings: { dates_pending: true } } : []
      const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok), single: async () => ({ data: rows, error: null }) }
      for (const m of ['select', 'eq', 'neq', 'limit']) chain[m] = () => chain
      return chain as never
    })
    renderWithProviders(<Welcome firstName="Me" tripId="t1" onContinue={() => {}} />)
    expect(await screen.findByText('Dates not decided yet')).toBeTruthy()
    expect(screen.queryByText('1–5 Mar 2027')).toBeNull()
  })
})
