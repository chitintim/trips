// @vitest-environment happy-dom
/** "Your to-dos": personal only, what is left after the card above, questions as one row, and no to-do rows that wait. */
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Todo } from '../../../lib/todos/types'
import { YourTodosCard, type YourTodosCardProps } from './YourTodosCard'

const todo = (kind: string, id: string, title: string, extra: Partial<Todo> = {}) =>
  ({ id: `${kind}:${id}`, kind, title, subtitle: null, link: `?open=${kind}:${id}`, overdue: false, group: 'personal', ...extra }) as unknown as Todo
const state = vi.hoisted(() => ({ todos: [] as unknown[], isError: false }))

vi.mock('../../../lib/queries/useTodos', () => ({ useTodos: () => ({ todos: state.todos, info: [], isLoading: false, isError: state.isError, snapshot: state.isError ? null : {} }) }))
vi.mock('../../actions/lib/useTodoGroups', () => ({ useTodoGroups: () => ({ groups: [], isLoading: true, failed: false, isParticipant: true, finished: false }) }))
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u' } }) }))
vi.mock('../lib/useTickTodo', () => ({ useTickTodo: () => ({ ticked: [], tick: () => {} }) }))

afterEach(() => {
  cleanup()
  state.isError = false
})

const draw = (todos: Todo[], props: Partial<YourTodosCardProps> = {}) => {
  state.todos = todos
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <YourTodosCard tripId="t" {...props} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}
const reply = todo('rsvp', 't', 'Are you coming to Japan?')
const pay = todo('pay', 's', 'Pay Sam £10')

describe('Your to-dos', () => {
  it('leaves the reply to the card above: the heading counts what is listed', () => {
    draw([reply, pay], { asking: true, shownAbove: ['rsvp'] })
    expect(screen.queryByText('Are you coming to Japan?')).toBeNull()
    expect(screen.getByText('Pay Sam £10')).toBeTruthy()
    // The heading's number is the badge's: what is said higher up is counted, and said (142 section 6.1 row 12).
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your to-dos 2')
    expect(screen.getByText('1 to-do is above.')).toBeTruthy()
  })

  it('leaves out what "Where you stand" shows', () => {
    draw([pay, todo('task', '1', 'Task 1', { link: '?open=todo:1' })], { cardAbove: true, taken: ['pay:s'] })
    expect(screen.queryByText('Pay Sam £10')).toBeNull()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your to-dos 2')
    expect(screen.getByText('1 to-do is above.')).toBeTruthy()
  })

  it('draws nothing, not even "all set", when the card above took the only one', () => {
    const { container } = draw([pay], { cardAbove: true, taken: ['pay:s'] })
    expect(container.textContent).toBe('')
  })

  it('says nothing at all when the reply is the only thing', () => {
    const { container } = draw([reply], { asking: true, shownAbove: ['rsvp'] })
    expect(container.textContent).toBe('')
  })

  it('leaves organiser to-dos to the Organising list', () => {
    draw([pay, todo('org_book', 'o', 'Book: Pass', { group: 'organiser' })])
    expect(screen.queryByText('Book: Pass')).toBeNull()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your to-dos 1')
  })

  it('shows four rows, overdue first, then "See all"; a task has a tick box and the bring emoji is gone', () => {
    const tasks = [1, 2, 3, 4].map((n) => todo('task', String(n), `Task ${n}`, { link: `?open=todo:${n}` }))
    draw([...tasks, todo('task', 'b', '🎒 Bring: Goggles', { link: '?open=bring:b', overdue: true, subtitle: 'You · was due 5 Jan' })])
    const rows = screen.getAllByTestId('today-todo')
    expect(rows).toHaveLength(4)
    expect(rows[0].textContent).toContain('Bring: Goggles')
    expect(rows[0].querySelector('[data-late]')?.textContent).toBe('was due 5 Jan')
    expect(rows[0].textContent).not.toContain('🎒')
    expect(screen.getByRole('checkbox', { name: 'Mark done: Task 1' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See all 5' }))
    expect(screen.getAllByTestId('today-todo')).toHaveLength(5)
  })

  it('gathers questions into one row, after money and before the rest', () => {
    draw([todo('task', '1', 'Task 1', { link: '?open=todo:1' }), todo('answer', 'a', 'Which lodge?'), todo('answer', 'b', 'Which day?'), pay], { cardAbove: true })
    expect(screen.getAllByTestId('today-todo').map((r) => r.textContent)).toEqual([
      expect.stringContaining('Pay Sam £10'),
      expect.stringContaining('2 questions need your answer'),
      expect.stringContaining('Task 1'),
    ])
  })

  it('says how many questions are above', () => {
    draw([pay, todo('answer', 'a', 'Which lodge?'), todo('answer', 'b', 'Which day?'), todo('answer', 'c', 'Which car?')], { cardAbove: true, taken: ['answer:a', 'answer:b', 'answer:c'] })
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Your to-dos 4')
    expect(screen.getByText('3 questions are above.')).toBeTruthy()
  })

  it('has nothing to tick on an archived trip', () => {
    draw([todo('task', '1', 'Task 1', { link: '?open=todo:1' })], { readOnly: true })
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('says one line when nothing is waiting, and offers Try again when loading failed', () => {
    draw([])
    expect(screen.getByText("You're all set")).toBeTruthy()
    cleanup()
    state.isError = true
    draw([])
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})
