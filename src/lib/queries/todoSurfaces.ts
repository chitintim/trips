import { computeInfo, computeTodos, hasOverdue, organiserOnlyTodos, personalTodos } from '../todos/computeTodos'
import { everyoneTodoIds, holdReason, splitHeldTodos, type HoldReason } from '../todos/heldTodos'
import type { Todo, TodoInfo, TripSnapshot } from '../todos/types'

/**
 * Pure cores behind the surfaces that show "how many to-dos": the trip header
 * pill (`useTodoCount`), the dashboard trip-card badge, and Today's "Your
 * to-dos" list. Everything is derived from `computeTodos`; nothing here filters
 * or slices the engine's list for the COUNT. Keeping it pure lets a unit test
 * pin the invariant that every surface agrees (todoSurfaces.test.ts).
 */

export interface TodoSurfaceCore {
  /** What the person is shown now. */
  todos: Todo[]
  /** True while to-dos wait for the reply to "Are you coming?" (see todos/heldTodos). */
  holding: boolean
  /** Somebody on the waitlist or not sure: to-dos for everyone wait in `held` (questions and money do not, and `holding` stays false). */
  waitingFor?: Exclude<HoldReason, 'reply'>
  /** The to-dos that wait; empty unless `holding` or `waitingFor`. Never counted, never shown as overdue. */
  held: Todo[]
  /** The engine's whole list, for links that arrive by email and must open whatever they name. Never for a count. */
  allTodos: Todo[]
  /** The one number every surface shows: `todos.length`. `undefined` while loading (no snapshot / no user): never 0. */
  count: number | undefined
  hasOverdue: boolean
  /** Non-counting lines (blocked on someone else). Never part of `count`. */
  info: TodoInfo[]
}

/** What `useTodos` / `useTodoCount` return for a signed-in user on one trip. */
export function todoSurfaceCore(snapshot: TripSnapshot | null, userId: string | null | undefined, now?: Date): TodoSurfaceCore {
  if (!snapshot || !userId) return { todos: [], holding: false, held: [], allTodos: [], count: undefined, hasOverdue: false, info: [] }
  const allTodos = computeTodos(snapshot, userId, now)
  const reason = holdReason(snapshot, userId, now)
  const holding = reason === 'reply'
  const { shown: todos, held } = splitHeldTodos(allTodos, reason, reason ? everyoneTodoIds(snapshot.actions) : undefined)
  const waitingFor = reason && reason !== 'reply' ? { waitingFor: reason } : {}
  return { todos, holding, ...waitingFor, held, allTodos, count: todos.length, hasOverdue: hasOverdue(todos), info: computeInfo(snapshot, userId, now) }
}

/** The dashboard trip-card badge: the same count as the header pill. */
export function tripCardBadgeCount(snapshot: TripSnapshot | null, userId: string | null | undefined, now?: Date): number | undefined {
  return todoSurfaceCore(snapshot, userId, now).count
}

export const TODAY_COLLAPSED_ROWS = 5

export interface TodayListModel {
  personal: Todo[]
  /** Personal rows visible right now (first 5 until expanded). */
  shownPersonal: Todo[]
  organiser: Todo[]
  /** Rows reachable on Today (all personal + all organiser): always equals the count. */
  total: number
  /** "See all (n)" when personal rows are hidden, else null. */
  seeAllCount: number | null
}

/** How Today's "Your to-dos" card splits the engine's list. Collapsing only hides rows behind "See all"; nothing is dropped. */
export function todayListModel(todos: Todo[], expanded: boolean): TodayListModel {
  const personal = personalTodos(todos)
  const organiser = organiserOnlyTodos(todos)
  return {
    personal,
    shownPersonal: expanded ? personal : personal.slice(0, TODAY_COLLAPSED_ROWS),
    organiser,
    total: personal.length + organiser.length,
    seeAllCount: personal.length > TODAY_COLLAPSED_ROWS ? personal.length : null,
  }
}
