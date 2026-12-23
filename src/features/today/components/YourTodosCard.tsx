import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, Icon, Row, Section, Skeleton, TickCircle } from '../../../components/ui'
import { useTodos } from '../../../lib/queries/useTodos'
import { personalTodos } from '../../../lib/todos/computeTodos'
import { DEEP_LINKS, TODO_EMPTY_STATE, answerAllLabel } from '../../../lib/todos/copy'
import type { Todo, TodoKind } from '../../../lib/todos/types'
import { WholeParts } from '../../actions/components/WholeParts'
import { useTodoGroups } from '../../actions/lib/useTodoGroups'
import { allTodosRowLabel, openSheetCount } from '../../actions/lib/todoSheetSummary'
import { canCreate } from '../../actions/lib/todoModel'
import { useAuth } from '../../../hooks/useAuth'
import { TODAY_ROWS, TODO_ICON, answerCardText, overdueFirst, tickTarget, todoMeta, todoTitle } from '../lib/todoRows'
import { useTickTodo } from '../lib/useTickTodo'

/** The engine's headline ends in a tick character; here the tick is the icon. */
const ALL_SET = TODO_EMPTY_STATE.headline.replace(/\s*\u2713$/, '')

/** Anchor for `?open=todos` (the shell scrolls Today to this element). */
export const YOUR_TODOS_ANCHOR = 'your-todos'

export interface YourTodosCardProps {
  tripId: string
  /** Opens the To-dos sheet (the group's to-dos and the bring list). */
  onOpenAll?: () => void
  /** Kinds already asked higher up the page (the reply, what you owe). They stay in the count and are listed once, there. */
  shownAbove?: ReadonlyArray<TodoKind>
  /** "Are you coming?" is above: no to-do rows that wait, no "all set", and the anchor is up there. */
  asking?: boolean
  /** Whether "Answer all" may be the page's one filled button. */
  filled?: boolean
  /** Whether "Confirm" on a payment said to be made to you may be it (it outranks every other). */
  confirmFilled?: boolean
  /** Archived: nothing to tick or answer. */
  readOnly?: boolean
  /** A money card on the page already says "All square": "You're all set" is not said as well. On a finished trip that card says the rest too. */
  saysSquare?: boolean
}

/** The note under the heading when part of the count is asked higher up the page. */
function aboveNote(hidden: Todo[]): string | null {
  if (hidden.length === 0) return null
  return hidden.some((t) => t.kind === 'rsvp') ? 'Includes your reply, asked above.' : 'Includes what you owe, shown above.'
}

/**
 * "Your to-dos": the person's own part of the engine's list (the organiser's jobs are in "Organising"). Questions are one card with one button; up to
 * four other to-dos follow, overdue first; a task is ticked in place, everything else opens its `?open=` link.
 */
export function YourTodosCard({ tripId, onOpenAll, shownAbove = [], asking = false, filled = false, confirmFilled = false, readOnly = false, saysSquare = false }: YourTodosCardProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const sheet = useTodoGroups(tripId)
  const { todos, held, info, isLoading, isError } = useTodos(tripId)
  const { ticked, tick } = useTickTodo(tripId)
  const [expanded, setExpanded] = useState(false)
  const anchor = asking ? undefined : YOUR_TODOS_ANCHOR

  if (isLoading) {
    return (
      <div id={anchor}>
        <Card>
          <Skeleton variant="list" lines={3} />
        </Card>
      </div>
    )
  }
  if (isError) {
    return (
      <Section id={anchor} title="Your to-dos">
          <Card>
            <div className="space-y-3">
              <p className="text-body text-[var(--text-primary)]">Couldn't load your to-dos. Check your connection and try again.</p>
              <Button variant="secondary" onClick={() => queryClient.refetchQueries({ predicate: (q) => q.state.status === 'error' })}>
                Try again
              </Button>
            </div>
          </Card>
      </Section>
    )
  }

  // replace: the link is read once and removed, so it must not leave an extra entry for Back to land on.
  const open = (link: string) => navigate({ search: link }, { replace: true })

  const personal = personalTodos(todos)
  const hidden = personal.filter((t) => shownAbove.includes(t.kind))
  const listed = personal.filter((t) => !shownAbove.includes(t.kind))
  const answers = readOnly ? [] : listed.filter((t) => t.kind === 'answer')
  // A payment somebody says they made to you waits on you and nobody else: first, so it is never behind "See all".
  const ordered = overdueFirst(listed.filter((t) => !answers.includes(t)))
  const rows = [...ordered.filter((t) => t.kind === 'confirm_payment'), ...ordered.filter((t) => t.kind !== 'confirm_payment')]
  const firstConfirm = rows.find((t) => t.kind === 'confirm_payment')?.id
  const fading = new Set(ticked.map((t) => t.todo.id))
  const visible = rows.filter((t) => !fading.has(t.id))
  for (const t of ticked) visible.splice(t.index, 0, t.todo)
  const shown = expanded ? visible : visible.slice(0, TODAY_ROWS)
  const hasList = listed.length > 0 || visible.length > 0

  const openCount = sheet.isLoading || sheet.isError ? 0 : openSheetCount(sheet.groups)
  // While "Are you coming?" is asked, the held to-dos have their own row ("6 to-dos are waiting"). With none held, this is the only way to the sheet.
  const allRow = !onOpenAll
    ? null
    : asking
      ? held.length === 0 && openCount > 0
        ? `Shared to-dos (${openCount} open)`
        : null
      : allTodosRowLabel({
          openCount,
          mine: todos.length,
          canCreate: canCreate({ userId: user?.id, isOrganizer: false, isParticipant: sheet.isParticipant, finished: sheet.finished || sheet.archived, whoSupported: false }),
          finished: sheet.finished,
        }).replace(/\s*\u2192$/, '')
  // A finished trip keeps the history in "Looking back".
  const shared = allRow && !sheet.finished && (
    <Card noPadding>
      <Row data-testid="all-todos-row" leading={<Icon name="todos" />} title={allRow} onClick={onOpenAll} />
    </Card>
  )
  const note = aboveNote(hidden)
  const card = answers.length > 0 ? answerCardText(answers.length, answers[0].title) : null

  return (
    <div id={anchor} className="space-y-3 empty:hidden">
      {hasList ? (
        <Section title="Your to-dos" count={personal.length}>
          <div className="space-y-3">
            {note && <p className="text-meta text-[var(--text-muted)]">{note}</p>}
            {/* The tab counts the organiser's jobs too: say so, or its number and this heading read as two counts of one thing. */}
            {todos.length > personal.length && (
              <p className="text-meta text-[var(--text-muted)]">
                {todos.length} to-dos in all: {personal.length} here and {todos.length - personal.length} under Organising.
              </p>
            )}
            {card && (
              <Card>
                <div className="space-y-3">
                  <div>
                    <p className="text-body font-semibold text-[var(--text-primary)]">{card.title}</p>
                    <p className="break-words text-meta text-[var(--text-muted)]">{card.meta}</p>
                  </div>
                  <Button write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => open(answers.length > 1 ? DEEP_LINKS.answerAll() : answers[0].link)}>
                    {/* The engine's label carries the time and an arrow; the card says the time above. */}
                    {answers.length > 1 ? answerAllLabel(answers.length).split(' · ')[0] : 'Answer'}
                  </Button>
                </div>
              </Card>
            )}
            {visible.length > 0 && (
              <Card noPadding>
                {shown.map((todo, index) => {
                  const tickable = !readOnly && !!tickTarget(todo)
                  const done = fading.has(todo.id)
                  return (
                    <Row
                      key={todo.id}
                      data-testid="today-todo"
                      className={done ? 'opacity-0 transition-opacity duration-[400ms]' : 'transition-opacity'}
                      title={todoTitle(todo)}
                      meta={todoMeta(todo) && <WholeParts text={todoMeta(todo) as string} />}
                      metaTone={todo.overdue ? 'danger' : 'muted'}
                      control={tickable ? <TickCircle checked={done} disabled={done} onChange={() => tick(todo, index)} label={`Mark done: ${todoTitle(todo)}`} /> : undefined}
                      leading={tickable ? undefined : <Icon name={TODO_ICON[todo.kind]} />}
                      onClick={tickable || readOnly ? undefined : () => open(todo.link)}
                      action={
                        todo.kind === 'confirm_payment' && !readOnly ? (
                          // Opens the payment on Settle up, where it is confirmed (with the warning if expenses have changed since).
                          <span className="mr-2">
                            {/* one-primary: only the first, and Today gives way to it */}
                            <Button write size="sm" variant={confirmFilled && todo.id === firstConfirm ? 'primary' : 'secondary'} onClick={() => open(todo.link)}>
                              Confirm
                            </Button>
                          </span>
                        ) : undefined
                      }
                    />
                  )
                })}
                {visible.length > TODAY_ROWS && (
                  <div className="inset-line flex justify-end px-2 py-1">
                    <Button size="sm" variant="quiet" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                      {expanded ? 'Show fewer' : `See all ${personal.length}`}
                    </Button>
                  </div>
                )}
              </Card>
            )}
          </div>
        </Section>
      ) : (
        // Nothing of their own to do. Somebody still being asked, or looking at an archived trip, is not told they are all set.
        !asking &&
        !readOnly &&
        !(saysSquare && sheet.finished) &&
        todos.length === 0 && (
          <Section title="Your to-dos">
            {!saysSquare && (
              <p className="flex items-center gap-3 text-body font-medium text-[var(--text-primary)]">
                <Icon name="done" className="text-[var(--text-success)]" />
                {ALL_SET}
              </p>
            )}
            <p className="text-meta text-[var(--text-muted)]">{TODO_EMPTY_STATE.body}</p>
          </Section>
        )
      )}
      {/* Not to-dos: blocked on someone else, so never counted. */}
      {info.length > 0 && !shownAbove.includes('pay') && (
        <ul className="space-y-1">
          {info.map((line) => (
            <li key={line.id} className="text-meta text-[var(--text-muted)]">
              {line.text}
            </li>
          ))}
        </ul>
      )}
      {shared}
    </div>
  )
}
