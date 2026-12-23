// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../../../lib/supabase', async () => (await import('../../../test/supabaseMock')).supabaseModule())
import { resetSupabaseMock, supabaseMock } from '../../../test/supabaseMock'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { UnfinishedDeletions } from './UnfinishedDeletions'

afterEach(cleanup)
beforeEach(resetSupabaseMock)

const HALF = { user_id: 'aaaaaaaa-0000-0000-0000-000000000001', started_at: '2026-03-01T12:00:00Z', data_removed_at: '2026-03-01T12:00:01Z', failed_step: 'sign_in' }
const EARLY = { user_id: 'bbbbbbbb-0000-0000-0000-000000000002', started_at: '2026-03-02T12:00:00Z', data_removed_at: null, failed_step: 'data' }

function tables(rows: unknown[]) {
  supabaseMock.rpc.mockResolvedValue({ data: [{ id: EARLY.user_id, full_name: 'Sam Test', email: 'sam@example.test' }], error: null })
  supabaseMock.from.mockImplementation(() => {
    const answer = { data: rows, error: null }
    const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok) }
    for (const m of ['select', 'is', 'in', 'order']) chain[m] = () => chain
    return chain as never
  })
}

describe('UnfinishedDeletions', () => {
  it('shows where each one stopped, and offers to finish only what has already removed the details', async () => {
    tables([HALF, EARLY])
    supabaseMock.functions.invoke.mockResolvedValue({ data: { success: true }, error: null })
    renderWithProviders(<UnfinishedDeletions />)
    expect(await screen.findByText(/stopped while closing the sign-in/)).toBeTruthy()
    expect(screen.getByText('Sam Test')).toBeTruthy()
    expect(screen.getByText(/Nothing has been removed/)).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Finish deleting account aaaaaaaa' }))
    await waitFor(() => expect(supabaseMock.functions.invoke).toHaveBeenCalledWith('delete-account', { body: { action: 'resume_deletion', userId: HALF.user_id, confirm: 'delete my account' } }))
  })

  it('names nobody, and still shows each one, on a database without the list', async () => {
    tables([EARLY])
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'missing' } })
    renderWithProviders(<UnfinishedDeletions />)
    expect(await screen.findByText('Account bbbbbbbb')).toBeTruthy()
    expect(supabaseMock.from).not.toHaveBeenCalledWith('users')
  })

  it('shows nothing when none is stuck', async () => {
    tables([])
    const { container } = renderWithProviders(<UnfinishedDeletions />)
    await waitFor(() => expect(supabaseMock.from).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
