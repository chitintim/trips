/** The organiser's one list on Today (brief 3.3). Pure: the order and which rows apply. */
import type { IconName } from '../../../components/ui'
import { getTripStatusLabel } from '../../../lib/tripStatus'
import { formatDeadlineLabel } from '../../../components/ui/Deadline'
import { isYmd } from '../../../lib/time/ymd'
import { endOfDayInZone, toInstant } from '../../../lib/time/zones'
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
  /** When it is due (epoch ms), for the rows that have a date. */
  due?: number
  /** What the button says when this row is the next thing on "Where you stand". */
  button?: string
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
  /** The trip's zone, for a due date with no time. */
  zone?: string
}

/** A row dated this close goes first, and is what an organiser with nothing of their own to do is shown. */
export const URGENT_WITHIN_MS = 3 * 86_400_000

const dueAt = (due: string | null | undefined, zone: string): number | undefined => {
  if (!due) return undefined
  const at = isYmd(due) ? endOfDayInZone(due, zone) : toInstant(due)
  return at?.getTime()
}

export const isUrgentRow = (row: Pick<OrganisingRow, 'due'>, now: number) => row.due !== undefined && row.due - now <= URGENT_WITHIN_MS

/** The stage row says what tapping it does. Catching the saved status up with the dates keeps its own title. */
function stageTitle(stage: StageSuggestion): string {
  if (stage.kind === 'sync') return stage.title
  if (stage.to === 'confirming_participants') return "Start asking who's coming"
  if (stage.to === 'booking_details') return 'Start planning'
  if (stage.to === 'booked_awaiting_departure') return 'Mark the trip ready to go'
  return stage.title
}

export function organisingList({ deadlines, todos, winningDates, stage, waitingPeople, readOnly, now = Date.now(), zone = 'Europe/London' }: OrganisingInput): OrganisingRow[] {
  const rows: OrganisingRow[] = [...deadlines]
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .map((d) => ({
      id: `cancel:${d.bookingId}`,
      icon: 'clock',
      title: `${d.title}: free cancellation ends`,
      // The same words as on Bookings.
      meta: formatDeadlineLabel(d.deadline, 'cancellation', now),
      tone: 'warn',
      due: new Date(d.deadline).getTime(),
      button: 'Open bookings',
      action: { type: 'console', view: 'bookings' },
    }))
  for (const t of todos) {
    // The first question is a question, not a setting: the gear stays on "Organiser tools".
    const icon = t.id === 'org_setup:question' ? 'question' : TODO_ICON[t.kind]
    rows.push({ id: t.id, icon, title: todoTitle(t), meta: todoMeta(t), tone: t.overdue ? 'danger' : 'muted', action: { type: 'link', link: t.link }, due: dueAt(t.due, zone) ?? (t.overdue ? now : undefined), button: t.actionLabel })
  }
  if (!readOnly && winningDates) {
    rows.push({ id: 'dates', icon: 'plan', title: 'Set the trip dates', meta: `The dates question has closed: ${winningDates}`, tone: 'muted', action: { type: 'dates' } })
  }
  if (!readOnly && stage) {
    rows.push({ id: 'stage', icon: 'flag', title: stageTitle(stage), meta: stage.kind === 'sync' || stage.to === 'confirming_participants' ? `The trip moves to ${getTripStatusLabel(stage.to)}` : stage.title, tone: 'muted', action: { type: 'stage' } })
  }
  if (waitingPeople > 0) {
    rows.push({
      id: 'waiting',
      icon: 'people',
      title: `Waiting on ${waitingPeople} ${waitingPeople === 1 ? 'person' : 'people'}`,
      meta: "See what's left for each person, or send a reminder",
      tone: 'muted',
      action: { type: 'console', view: 'waiting' },
    })
  }
  rows.push({ id: 'tools', icon: 'tools', title: 'Organiser tools', meta: 'Bookings, activity and emails', tone: 'muted', action: { type: 'console', view: 'waiting' } })
  const urgent = rows.filter((r) => isUrgentRow(r, now)).sort((a, b) => a.due! - b.due!)
  return [...urgent, ...rows.filter((r) => !isUrgentRow(r, now))]
}
