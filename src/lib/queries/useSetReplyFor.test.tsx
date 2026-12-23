// @vitest-environment happy-dom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { useSetReplyFor } from './useSetReplyFor'

const state = vi.hoisted(() => ({
  participants: [] as Array<Record<string, unknown>>,
  userRole: 'member',
  rpc: vi.fn(),
}))
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('./useTrip', () => ({
  useParticipants: () => ({ data: state.participants }),
  useCurrentUserRow: () => ({ data: { role: state.userRole } }),
}))
vi.mock('../callRpc', () => ({ callRpc: state.rpc }))

const client = new QueryClient()
const hook = () => renderHook(() => useSetReplyFor('t1'), { wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children) }).result.current
const row = (user_id: string, role: string, extra: Record<string, unknown> = { reply_set_by: null }) => ({ user_id, role, ...extra })

beforeEach(() => {
  state.userRole = 'member'
  state.rpc.mockReset()
})

describe('useSetReplyFor', () => {
  it('is offered to an organiser and a site admin once the columns have been read, and to nobody else', () => {
    state.participants = [row('me', 'organizer'), row('them', 'participant')]
    expect(hook().available).toBe(true)
    state.participants = [row('me', 'participant'), row('them', 'organizer')]
    expect(hook().available).toBe(false)
    state.userRole = 'admin'
    expect(hook().available).toBe(true)
    expect(state.rpc).not.toHaveBeenCalled()
  })

  it('is not offered against a database without the columns, without asking the server', () => {
    state.participants = [row('me', 'organizer', {}), row('them', 'participant', {})]
    expect(hook().available).toBe(false)
    expect(state.rpc).not.toHaveBeenCalled()
  })

  it('sends a trimmed note, or none, and answers with what was stored', async () => {
    state.participants = [row('me', 'organizer')]
    state.rpc.mockResolvedValue({ data: 'waitlist', error: null })
    await expect(hook().setReply('them', 'confirmed', '  said so  ')).resolves.toBe('waitlist')
    expect(state.rpc).toHaveBeenLastCalledWith('set_reply_for', { p_trip_id: 't1', p_user_id: 'them', p_status: 'confirmed', p_note: 'said so' })
    await hook().setReply('them', 'declined', '   ')
    expect(state.rpc.mock.calls[state.rpc.mock.calls.length - 1]?.[1]).toMatchObject({ p_note: null })
  })

  it("rejects with the database's sentence and hint", async () => {
    state.rpc.mockResolvedValue({ data: null, error: { message: 'Only they can change that.', hint: 'they_said_yes', code: 'P0001' } })
    await expect(hook().setReply('them', 'declined')).rejects.toMatchObject({ message: 'Only they can change that.', hint: 'they_said_yes' })
  })
})
