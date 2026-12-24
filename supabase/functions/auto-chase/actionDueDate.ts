// Pure date helpers for the to-do deadline reminders. A to-do's due date is a calendar DATE, so everything here compares calendar dates: `today` is
// "today on the trip's calendar" (tripToday from _shared/time), never a UTC instant. That makes "tomorrow" mean the same thing the app shows.
import { formatDateShort } from '../_shared/time/format.ts'
import { diffDays, isYmd } from '../_shared/time/ymd.ts'

/** A minimal shape of the fields we need off a trip_actions row. */
export interface ActionDueDateInput {
  deadline_kind: 'fixed' | 'before_trip'
  due_date: string | null
  tripStartDate: string | null
}

/**
 * Effective due date for a trip_action: `due_date` for 'fixed', the trip's `start_date` for 'before_trip'. Null when there is no date to chase
 * against (e.g. 'before_trip' on a trip with no start date yet).
 */
export function effectiveActionDueDate(action: ActionDueDateInput): string | null {
  const d = action.deadline_kind === 'before_trip' ? action.tripStartDate : action.due_date
  return d && isYmd(d.slice(0, 10)) ? d.slice(0, 10) : null
}

/** Days from `today` to the due date (negative once it has passed). null for an invalid date. */
export function daysUntilDue(dueDate: string, today: string): number | null {
  return diffDays(today, dueDate)
}

/** True once the due day is over: today is after the due date. Due today is not overdue. */
export function isActionOverdue(dueDate: string, today: string): boolean {
  const n = daysUntilDue(dueDate, today)
  return n !== null && n < 0
}

/**
 * Staged reminder ladder. Each open to-do earns at most one reminder per person per stage:
 *   'd7'      due in 2 to 7 days;
 *   'd1'      due today or tomorrow;
 *   'overdue' the due day has passed.
 * null while it is more than 7 days away. A to-do created late simply never sends the earlier stages.
 */
export type ActionReminderStage = 'd7' | 'd1' | 'overdue'

export function actionReminderStage(dueDate: string, today: string): ActionReminderStage | null {
  const n = daysUntilDue(dueDate, today)
  if (n === null) return null
  if (n < 0) return 'overdue'
  if (n <= 1) return 'd1'
  if (n <= 7) return 'd7'
  return null
}

/** The status chip: "Was due 5 Jan", "Due today", "Due tomorrow", "Due in 5 days". */
export function actionDueChipLabel(dueDate: string, today: string): string {
  const n = daysUntilDue(dueDate, today)
  if (n === null) return 'Due soon'
  if (n < 0) return `Was due ${formatDateShort(dueDate.slice(0, 10))}`
  if (n === 0) return 'Due today'
  if (n === 1) return 'Due tomorrow'
  return `Due in ${n} days`
}
