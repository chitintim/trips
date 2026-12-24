/** Pure: how Today draws the engine's to-dos. Nothing here filters the count. */
import type { IconName } from '../../../components/ui'
import { formatDayMonth } from '../../../lib/todos/copy'
import type { Todo, TodoKind } from '../../../lib/todos/types'

export const TODAY_ROWS = 4

/** The bring-list titles start with an emoji (shared with the emails); it is not shown here. */
export function todoTitle(todo: Pick<Todo, 'title'>): string {
  return todo.title.replace(/^\u{1F392}\s*/u, '')
}

/** Overdue first; otherwise the engine's order is kept. */
export function overdueFirst<T extends Pick<Todo, 'overdue'>>(todos: ReadonlyArray<T>): T[] {
  return [...todos.filter((t) => t.overdue), ...todos.filter((t) => !t.overdue)]
}

/** The second line. A late one with nothing else to say says which day has gone (the colour never carries it alone). */
export function todoMeta(todo: Pick<Todo, 'subtitle' | 'overdue' | 'due'> & Partial<Pick<Todo, 'kind' | 'title'>>): string | undefined {
  // A receipt's name is not said twice: where the title holds it, the second line does not repeat it.
  if (todo.subtitle && todo.kind === 'claim' && todo.title) {
    const rest = todo.subtitle.split(' · ').filter((part) => !todo.title!.includes(part))
    return rest.join(' · ') || undefined
  }
  if (todo.subtitle) return todo.subtitle
  return todo.overdue && todo.due ? `Was due ${formatDayMonth(todo.due.slice(0, 10))}` : undefined
}

/** A to-do for the whole group is not marked in the colour that means "you". */
export const isOwnTodo = (todo: Pick<Todo, 'subtitle'>): boolean => !/^everyone\b/i.test(todo.subtitle ?? '')

/** Which table a task lives in, read from its own link: the two have different tick hooks. */
export function tickTarget(todo: Pick<Todo, 'kind' | 'link'>): { table: 'action' | 'checklist'; id: string } | null {
  if (todo.kind !== 'task') return null
  const m = /^\?open=(todo|bring):(.+)$/.exec(todo.link)
  return m ? { table: m[1] === 'todo' ? 'action' : 'checklist', id: m[2] } : null
}

export const TODO_ICON: Record<TodoKind, IconName> = {
  rsvp: 'question',
  answer: 'question',
  task: 'todos',
  pay: 'swap',
  confirm_payment: 'cash',
  respond_payment: 'cash',
  claim: 'receipt',
  travel: 'plane',
  waitlist_offer: 'person-add',
  org_decide: 'question',
  org_tie: 'question',
  org_book: 'ticket',
  org_setup: 'tools',
}

export function answerCardText(count: number, firstTitle: string): { title: string; meta: string } {
  if (count === 1) return { title: '1 question needs your answer', meta: firstTitle }
  const minutes = Math.max(1, Math.round(count * 0.7))
  return { title: `${count} questions need your answer`, meta: `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, one at a time` }
}

export function waitingLine(count: number): string {
  return `${count} to-do${count === 1 ? ' is' : 's are'} waiting`
}
