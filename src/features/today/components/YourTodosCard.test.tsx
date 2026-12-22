// @vitest-environment happy-dom
/** "Are you coming?" is shown once: by the card at the top of Today when that shows, otherwise as a row here. The count includes it either way. */
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Todo } from '../../../lib/todos/types'
import { YourTodosCard } from './YourTodosCard'

const todos = [
  { id: 'rsvp:t', kind: 'rsvp', title: 'Are you coming to Japan?', actionLabel: 'Answer', link: '?open=rsvp', overdue: false, group: 'personal' },
  { id: 'travel:t', kind: 'travel', title: 'Add your travel', actionLabel: 'Add', link: '?open=travel-details', overdue: false, group: 'personal' },
] as unknown as Todo[]

vi.mock('../../../lib/queries/useTodos', () => ({ useTodos: () => ({ todos, info: [], isLoading: false, isError: false }) }))
vi.mock('../../actions/lib/useTodoGroups', () => ({ useTodoGroups: () => ({ groups: [], isLoading: true, isError: false, isParticipant: true, finished: false }) }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u' } }) }))

afterEach(cleanup)

const draw = (askedAbove: boolean) =>
  render(
    <MemoryRouter>
      <YourTodosCard tripId="t" askedAbove={askedAbove} />
    </MemoryRouter>
  )

describe('YourTodosCard and the "Are you coming?" card', () => {
  it('leaves the reply row to the card above, keeping the count', () => {
    draw(true)
    expect(screen.queryByText('Are you coming to Japan?')).toBeNull()
    expect(screen.getByText('Add your travel')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('2 to')
    expect(screen.getByText('Includes your reply, asked at the top of this page.')).toBeTruthy()
  })

  it('lists it when no card is showing', () => {
    draw(false)
    expect(screen.getByText('Are you coming to Japan?')).toBeTruthy()
    expect(screen.queryByText('Includes your reply, asked at the top of this page.')).toBeNull()
  })
})
