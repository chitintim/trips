// @vitest-environment happy-dom
// Where an archived trip's to-dos go: under their ordinary headings, never "After you reply", because nobody can reply there.
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const { db } = vi.hoisted(() => ({ db: { archivedAt: null as string | null } }))

vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('../../../lib/queries/useTrip', () => ({
  useTrip: () => ({
    data: { id: 't', status: 'booking_details', start_date: '2999-06-01', end_date: '2999-06-08', confirmation_enabled: true, confirmation_deadline: null, archived_at: db.archivedAt },
  }),
  useParticipants: () => ({ data: [{ user_id: 'me', active: true, confirmation_status: 'pending' }] }),
}))
vi.mock('../../../lib/queries/useActions', () => ({
  useActions: () => ({
    data: [{ id: 'a', title: 'Passport', notes: null, created_by: 'sam', assigned_to: null, deadline_kind: 'fixed', due_date: '2999-01-01', completed_at: null, completed_by: null, section_id: null, trip_action_completions: [] }],
  }),
  useSectionVoters: () => new Map(),
}))
vi.mock('../../../lib/queries/usePlanning', () => ({ useSections: () => ({ data: [] }) }))
vi.mock('../../../lib/queries/useChecklists', () => ({ useChecklists: () => ({ data: [] }) }))

import { useTodoGroups } from './useTodoGroups'

describe('useTodoGroups on an archived trip', () => {
  it('holds the to-dos of somebody who has not replied', () => {
    db.archivedAt = null
    expect(renderHook(() => useTodoGroups('t')).result.current).toMatchObject({ holding: true, archived: false })
  })

  it('holds nothing once archived: the to-do is under its ordinary heading', () => {
    db.archivedAt = '2027-01-01T00:00:00Z'
    const { result } = renderHook(() => useTodoGroups('t'))
    expect(result.current).toMatchObject({ holding: false, archived: true })
    expect(result.current.groups.yours.map((v) => v.id)).toEqual(['a'])
  })
})
