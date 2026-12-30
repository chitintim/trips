import { loadView } from '../../../lib/queries/loadView'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Button, Card, Icon, Row, Section, Skeleton, TickCircle } from '../../../components/ui'
import { useTodos } from '../../../lib/queries/useTodos'
import { personalTodos } from '../../../lib/todos/computeTodos'
import { DEEP_LINKS, TODO_EMPTY_STATE } from '../../../lib/todos/copy'
import type { Todo, TodoKind } from '../../../lib/todos/types'
import { LateMeta } from '../../actions/components/LateMeta'
import { useTodoGroups } from '../../actions/lib/useTodoGroups'
import { allTodosRowLabel, openSheetCount } from '../../actions/lib/todoSheetSummary'
import { canCreate } from '../../actions/lib/todoModel'
import { useAuth } from '../../../hooks/useAuth'
import { TODAY_ROWS, TODO_ICON, answerCardText, isOwnTodo, overdueFirst, tickTarget, todoMeta, todoTitle, waitingLine } from '../lib/todoRows'
import { listOrder, NOTHING_NEEDS_YOU, WILL_EMAIL } from '../lib/whereYouStand'
import { keepFocusWhenItLeaves } from '../../actions/lib/keepFocus'
import { useTickTodo } from '../lib/useTickTodo'
import { HELD_HEADING } from '../../../lib/todos/heldTodos'

/** The engine's headline ends in a tick character; here the tick is the icon. */
const ALL_SET = TODO_EMPTY_STATE.headline.replace(/\s*\u2713$/, '')

/** Anchor for `?open=todos` (the shell scrolls Today to this element). */
export const YOUR_TODOS_ANCHOR = 'your-todos'

export interface YourTodosCardProps {
  tripId: string
  /** Opens the To-dos sheet (the group's to-dos and the bring list). */
  onOpenAll?: () => void
  /** Kinds already asked higher up the page (the reply, what you owe). They are listed once, there. */
  shownAbove?: ReadonlyArray<TodoKind>
  /** The to-dos "Where you stand" stands for: this list is what is left. */
  taken?: ReadonlyArray<string>
  /** "Where you stand" or "Are you coming?" is above: no "all set" here, and the `?open=todos` anchor is up there. */
  cardAbove?: boolean
  /** "Are you coming?" is above: no to-do rows that wait. */
  asking?: boolean
  /** Whether "Confirm" on a payment said to be made to you may be the page's one filled button. */
  confirmFilled?: boolean
  /** Archived: nothing to tick or answer. */
  readOnly?: boolean
  /** A money card on the page already says "All square": "You're all set" is not said as well. On a finished trip that card says the rest too. */
  saysSquare?: boolean
  /** Reminder emails reach this person for this trip: only then is an email promised. */
  willEmail?: boolean
  /** The page is still loading out of sight: no `?open=todos` anchor yet. */
  hidden?: boolean
}

/** The engine's "nothing to do" words, with the email promised only where it is true. */
const emptyBody = (willEmail: boolean) => (willEmail ? TODO_EMPTY_STATE.body : TODO_EMPTY_STATE.body.replace(` ${WILL_EMAIL}`, '').trim() || NOTHING_NEEDS_YOU)

/** "3 questions are above.": how many of the number in the heading are said higher up the page. */
function aboveWords(above: ReadonlyArray<Todo>): string {
  const n = above.length
  const noun = above.every((t) => t.kind === 'answer') ? 'question' : 'to-do'
  return `${n} ${noun}${n === 1 ? ' is' : 's are'} above.`
}

/**
 * "Your to-dos": the person's own part of the engine's list (the organiser's jobs are in "Organising"), without what "Where you stand" above already
 * shows. In the card's order, up to four rows and "See all"; a task is ticked in place, everything else opens its `?open=` link.
 */
export function YourTodosCard({ tripId, onOpenAll, shownAbove = [], taken = [], cardAbove = false, asking = false, confirmFilled = false, readOnly = false, saysSquare = false, willEmail = false, hidden = false }: YourTodosCardProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const sheet = useTodoGroups(tripId)
  const state = useTodos(tripId)
  const { todos, held, info, waitingFor } = state
  const view = loadView({ ...state, data: state.snapshot ?? undefined })
  const { ticked, tick } = useTickTodo(tripId)
  const [expanded, setExpanded] = useState(false)
  const anchor = cardAbove || asking || hidden ? undefined : YOUR_TODOS_ANCHOR

  if (view === 'loading') {
    return (
      <div id={anchor}>
        <Card>
          <Skeleton variant="list" lines={3} />
        </Card>
      </div>
    )
  }
  if (view === 'failed') {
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
  const listed = personal.filter((t) => !shownAbove.includes(t.kind) && !taken.includes(t.id))
  // Questions are one row, however many.
  const answers = readOnly ? [] : listed.filter((t) => t.kind === 'answer')
  const rows = overdueFirst(listed.filter((t) => !answers.includes(t))).sort(listOrder)
  const firstConfirm = rows.find((t) => t.kind === 'confirm_payment')?.id
  const fading = new Set(ticked.map((t) => t.todo.id))
  const visible = rows.filter((t) => !fading.has(t.id) && !taken.includes(t.id))
  for (const t of ticked) if (!taken.includes(t.todo.id)) visible.splice(t.index, 0, t.todo)
  const card = answers.length > 0 ? answerCardText(answers.length, answers[0].title) : null
  // The questions row sits after money and before the rest, as on the card above.
  const answersAt = visible.findIndex((t) => listOrder(t, answers[0] ?? t) > 0)
  const before = card ? (answersAt < 0 ? visible.length : answersAt) : 0
  const room = TODAY_ROWS - (card ? 1 : 0)
  const shown = expanded ? visible : visible.slice(0, room)
  const hasList = listed.length > 0 || visible.length > 0
  // One number: what the badge shows, less the organiser's jobs (142 section 6.1 row 12). What is said higher up is counted, and said.
  const count = personal.length
  const above = personal.filter((t) => !listed.includes(t))
  const aboveLine = above.length > 0 ? aboveWords(above) : null

  const openCount = sheet.isLoading || sheet.failed ? 0 : openSheetCount(sheet.groups)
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

  const answerRow = card && (
    <Row
      key="answers"
      data-testid="today-todo"
      leading={<Icon name="question" />}
      title={card.title}
      meta={card.meta}
      onClick={() => open(answers.length > 1 ? DEEP_LINKS.answerAll() : answers[0].link)}
    />
  )

  const todoRow = (todo: Todo, index: number) => {
    const tickable = !readOnly && !!tickTarget(todo)
    const done = fading.has(todo.id)
    return (
      <Row
        key={todo.id}
        data-testid="today-todo"
        // Large text: the words go under the tick circle rather than break (142 section 4.3).
        className={`${done ? 'opacity-0 transition-opacity duration-[400ms]' : 'transition-opacity'} [&>button]:!min-w-[min(8em,100%)] [&>div]:!min-w-[min(8em,100%)]`}
        title={todoTitle(todo)}
        meta={todoMeta(todo) && <LateMeta text={todoMeta(todo) as string} own={isOwnTodo(todo)} />}
        control={
          tickable ? (
            <TickCircle
              checked={done}
              disabled={done}
              onChange={() => {
                keepFocusWhenItLeaves(() => document.querySelector<HTMLElement>('[data-testid="where-you-stand"] h2, [data-testid="where-you-stand"] button'))
                tick(todo, index)
              }}
              label={`Mark done: ${todoTitle(todo)}`}
            />
          ) : undefined
        }
        leading={tickable ? undefined : <Icon name={TODO_ICON[todo.kind]} />}
        onClick={tickable || readOnly ? undefined : () => open(todo.link)}
        action={
          todo.kind === 'confirm_payment' && !readOnly ? (
            // Opens the payment on Settle up, where it is confirmed (with the warning if expenses have changed since).
            <span className="mr-2">
              {/* one-primary: only the first, and only where nothing above asks */}
              <Button write size="sm" variant={confirmFilled && todo.id === firstConfirm ? 'primary' : 'secondary'} onClick={() => open(todo.link)}>
                Confirm
              </Button>
            </span>
          ) : undefined
        }
      />
    )
  }
  const items = shown.map(todoRow)
  if (answerRow) items.splice(Math.min(before, items.length), 0, answerRow)

  return (
    <div id={anchor} className="space-y-3 empty:hidden">
      {hasList ? (
        <Section title="Your to-dos" count={count}>
          <Card noPadding>
            {aboveLine && <p className="px-4 py-3 text-meta text-[var(--text-muted)]">{aboveLine}</p>}
            {items}
            {visible.length > room && (
              <div className="inset-line flex justify-end px-2 py-2">
                <Button size="sm" variant="quiet" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                  {expanded ? 'Show fewer' : `See all ${count}`}
                </Button>
              </div>
            )}
          </Card>
        </Section>
      ) : (
        // Nothing of their own to do. With a card above, that card says so; somebody looking at an archived trip is not told they are all set.
        !asking &&
        !cardAbove &&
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
            <p className="text-meta text-[var(--text-muted)]">{emptyBody(willEmail)}</p>
          </Section>
        )
      )}
      {/* The to-dos for everyone, for somebody on the waitlist or not sure. */}
      {waitingFor && held.length > 0 && (
        <Section title={HELD_HEADING[waitingFor]}>
          <Card noPadding>
            <Row leading={<Icon name="todos" />} title={waitingLine(held.length)} onClick={onOpenAll} />
          </Card>
        </Section>
      )}
      {/* Not to-dos: blocked on someone else, so never counted. */}
      {info.length > 0 && !shownAbove.includes('pay') && (
        <ul className="space-y-1">
          {info.map((line) => (
            <li key={line.id} className={`${line.text.length >= 120 ? 'text-body' : 'text-meta'} text-[var(--text-muted)]`}>
              {line.text}
            </li>
          ))}
        </ul>
      )}
      {shared}
    </div>
  )
}
