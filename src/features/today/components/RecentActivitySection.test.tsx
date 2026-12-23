// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RecentActivitySection } from './RecentActivitySection'

const entries = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, actor: null, verb: 'vote_cast', entity: null, metadata: null, created_at: '2026-01-01T00:00:00Z' }))
vi.mock('react-router-dom', () => ({ useNavigate: () => () => undefined }))
vi.mock('../../../lib/queries/useActivityFeed', () => ({ ACTIVITY_PAGE: 100, useActivityFeed: () => ({ data: entries }) }))
vi.mock('../../../lib/queries/useTrip', () => ({ useParticipants: () => ({ data: [] }) }))

afterEach(cleanup)

describe('recent activity', () => {
  it('shows more on request until everything is out', () => {
    render(<RecentActivitySection tripId="t" />)
    fireEvent.click(screen.getByRole('button', { name: /Recent activity/ }))
    expect(screen.getAllByRole('listitem')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(24)
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(30)
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })
})
