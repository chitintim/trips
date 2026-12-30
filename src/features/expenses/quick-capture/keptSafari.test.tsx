// @vitest-environment happy-dom
/** The warning that Safari may clear what is waiting: said while it can still be added, a freeze included. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KeptExpensesRow } from './KeptExpensesRow'
import type { Trip } from '../../../types'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u' } }) }))
vi.mock('../../../lib/offline/phone', () => ({ isSafariTab: () => true, askToPersist: () => undefined }))
vi.mock('../lib/keptExpenses', () => ({ useKeptExpenses: () => [{ clientId: 'c', draft: { description: 'Taxi' }, savedAt: 0 }], keepExpense: () => true, removeKept: () => undefined }))
vi.mock('../editor/LazyExpenseEditor', () => ({ LazyExpenseEditor: () => null }))

afterEach(cleanup)

const show = (trip: object) => render(<KeptExpensesRow trip={{ id: 't', ...trip } as Trip} />)

describe('a kept expense in a Safari tab', () => {
  it('can be added now', () => {
    show({})
    expect(screen.getByText("Safari may clear it if you don't open Trips for about a week, so add it when you have signal.")).toBeTruthy()
  })
  it('balances frozen: still warned, and told when it can be added', () => {
    show({ settlement_snapshot: {} })
    expect(screen.getByText("You can add it after an organiser unfreezes balances. Safari may clear it if you don't open Trips for about a week.")).toBeTruthy()
  })
  it('archived: it can never be added, so nothing about adding it', () => {
    show({ archived_at: '2027-01-01T00:00:00Z' })
    expect(screen.queryByText(/Safari may clear/)).toBeNull()
  })
})
