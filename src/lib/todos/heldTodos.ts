import type { HoldReason } from './counted'
import type { Todo, TodoKind, TripSnapshot } from './types'

export { holdReason, isHoldingTodos, type HoldReason } from './counted'

/**
 * To-dos wait until the person has said whether they are coming. IN THE APP ONLY: this file is deliberately not part of the engine that is mirrored into
 * the edge functions (computeTodos.ts), so reminder emails are unchanged. Who is held, and so who is counted, is `./counted` (mirrored). It is read in one place, todoSurfaceCore,
 * which the Today tab's count, Today itself and Plan all use. The to-dos sheet, which
 * lists both tables rather than the engine's to-dos, asks isHoldingTodos directly, so it never has to wait for the whole snapshot.
 */

/** Kinds that only matter to somebody who is coming. Money, the reply itself and an organiser's jobs never wait. */
const WAITS_FOR_REPLY: ReadonlySet<TodoKind> = new Set<TodoKind>(['answer', 'task', 'travel'])

export const HELD_HEADING: Record<HoldReason, string> = { reply: 'After you reply', place: 'If you get a place', decide: 'If you decide to come' }

/** The ids of the to-dos that are asked of everyone (a checklist item always has a name on it). */
export function everyoneTodoIds(actions: TripSnapshot['actions']): Set<string> {
  return new Set(actions.filter((a) => !a.assigned_to).map((a) => `task:${a.id}`))
}

/** Split the engine's list into what is shown now and what waits. Order is kept. */
export function splitHeldTodos(todos: ReadonlyArray<Todo>, holding: boolean | HoldReason | null, everyone: ReadonlySet<string> = new Set()): { shown: Todo[]; held: Todo[] } {
  if (!holding) return { shown: [...todos], held: [] }
  const waits = (t: Todo) => t.group === 'personal' && (holding === true || holding === 'reply' ? WAITS_FOR_REPLY.has(t.kind) : everyone.has(t.id))
  return { shown: todos.filter((t) => !waits(t)), held: todos.filter(waits) }
}
