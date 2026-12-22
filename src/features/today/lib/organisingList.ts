/** The organiser's one list on Today (brief 3.3). Pure: the order and which rows apply. */
import type { IconName } from '../../../components/ui'
import { getTripStatusLabel } from '../../../lib/tripStatus'
import type { Todo } from '../../../lib/todos/types'
import type { StageSuggestion } from './stageSuggestions'
import { TODO_ICON, todoMeta, todoTitle } from './todoRows'

export type ConsoleViewName = 'waiting' | 'bookings' | 'activity' | 'emails'

export type OrganisingAction = { type: 'console'; view: ConsoleViewName } | { type: 'link'; link: string } | { type: 'dates' } | { type: 'stage' }

export interface OrganisingRow {
  id: string
  icon: IconName
  title: string
  meta?: string
  tone: 'muted' | 'warn' | 'danger'
  action: OrganisingAction
}

export interface OrganisingInput {
  /** Bookings whose free cancellation ends within 7 days (upcomingCancellationDeadlines). */
  deadlines: ReadonlyArray<{ bookingId: string; title: string; deadline: string }>
  /** The engine's organiser-group to-dos. The only rows that are counted. */
  todos: ReadonlyArray<Todo>
  /** "3–10 May 2027" once the trip dates question has closed with a winner. */
  winningDates: string | null
  stage: StageSuggestion | null
  /** Other people who still owe something. */
  waitingPeople: number
  /** Archived: nothing that would change the trip. */
  readOnly: boolean
  now?: number
}

export function cancellationLeft(deadline: string, now: number): string {
  const days = Math.max(1, Math.ceil((new Date(deadline).getTime() - now) / 86_400_000))
  return `${days} ${days === 1 ? 'day' : 'days'} left`
}

export function organisingList({ deadlines, todos, winningDates, stage, waitingPeople, readOnly, now = Date.now() }: OrganisingInput): OrganisingRow[] {
  const rows: OrganisingRow[] = [...deadlines]
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .map((d) => ({
      id: `cancel:${d.bookingId}`,
      icon: 'clock',
      title: `${d.title}: free cancellation ends`,
      meta: cancellationLeft(d.deadline, now),
      tone: 'warn',
      action: { type: 'console', view: 'bookings' },
    }))
  for (const t of todos) {
    // The first question is a question, not a setting: the gear stays on "Organiser tools".
    const icon = t.id === 'org_setup:question' ? 'question' : TODO_ICON[t.kind]
    rows.push({ id: t.id, icon, title: todoTitle(t), meta: todoMeta(t), tone: t.overdue ? 'danger' : 'muted', action: { type: 'link', link: t.link } })
  }
  if (!readOnly && winningDates) {
    rows.push({ id: 'dates', icon: 'plan', title: 'Set the trip dates', meta: `The dates question has closed: ${winningDates}`, tone: 'muted', action: { type: 'dates' } })
  }
  if (!readOnly && stage) {
    rows.push({ id: 'stage', icon: 'flag', title: `Move the trip on to ${getTripStatusLabel(stage.to)}?`, meta: stage.title, tone: 'muted', action: { type: 'stage' } })
  }
  if (waitingPeople > 0) {
    rows.push({
      id: 'waiting',
      icon: 'people',
      title: `Waiting on ${waitingPeople} ${waitingPeople === 1 ? 'person' : 'people'}`,
      meta: 'See who owes what, or send a reminder',
      tone: 'muted',
      action: { type: 'console', view: 'waiting' },
    })
  }
  rows.push({ id: 'tools', icon: 'tools', title: 'Organiser tools', meta: 'Bookings, activity and emails', tone: 'muted', action: { type: 'console', view: 'waiting' } })
  return rows
}
