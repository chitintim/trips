import { deviceZone, useNow } from '../../../lib/time'
import { formatDayMonth } from '../../../lib/todos/copy'
import { HTMLAttributes, forwardRef } from 'react'
import { deadlineUrgency } from '../../../lib/dates'

// ============================================================================
// TYPES
// ============================================================================

export interface DeadlineProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  /**
   * ISO date or datetime string this deadline falls on/at.
   */
  date: string

  /**
   * What kind of deadline this is, used only to pick the words once it has
   * gone by (e.g. "Question closed" vs "Was due 5 Jan"). Purely cosmetic.
   */
  kind?: 'deadline' | 'vote' | 'offer' | 'cancellation'

  /** Accepted; the words look the same. */
  compact?: boolean

  /** Accepted; the words look the same. */
  size?: 'sm' | 'md'
}

// ============================================================================
// HELPERS
// ============================================================================

// A plain deadline that has gone by is named by its day, never counted and never in red (GLOSSARY, "Was due").
const PASSED_LABEL: Record<Exclude<NonNullable<DeadlineProps['kind']>, 'deadline'>, string> = {
  vote: 'Question closed',
  offer: 'Offer expired',
  cancellation: 'Window closed',
}

/**
 * Urgency bucket: passed (drawn red except for a plain deadline), urgent (≤2 days, amber), soon
 * (≤7 days) and normal (both muted). Thresholds come from the shared
 * deadlineUrgency helper in lib/dates so every countdown chip (this
 * component, action-row badges, Today chips) agrees on when things turn
 * amber/red.
 */
export function getDeadlineUrgency(date: string, now: number = Date.now()): 'passed' | 'urgent' | 'soon' | 'normal' {
  const target = new Date(date).getTime()
  const diffMs = target - now
  if (diffMs <= 0) return 'passed'
  const daysLeft = Math.floor(diffMs / (24 * 60 * 60 * 1000))
  const urgency = deadlineUrgency(daysLeft)
  return urgency === 'overdue' ? 'passed' : urgency
}

/** A number and its unit, held together by a no-break space: "1 day", "6 hours". */
const amount = (n: number, unit: string) => `${n}\u00a0${unit}${n === 1 ? '' : 's'}`

/** "5 days left" / "1 hour left" / "Was due 5 Jan". */
export function formatDeadlineLabel(date: string, kind: DeadlineProps['kind'] = 'deadline', now: number = Date.now()): string {
  const target = new Date(date).getTime()
  const diffMs = target - now
  const absMs = Math.abs(diffMs)
  const days = Math.floor(absMs / (24 * 60 * 60 * 1000))
  const hours = Math.floor(absMs / (60 * 60 * 1000))
  const minutes = Math.floor(absMs / (60 * 1000))

  if (diffMs <= 0) {
    if (kind === 'deadline') return `Was due ${formatDayMonth(date, deviceZone())}`
    if (days >= 1) return `${PASSED_LABEL[kind]} · ${amount(days, 'day')} ago`
    return PASSED_LABEL[kind]
  }

  if (days >= 1) return `${amount(days, 'day')} left`
  if (hours >= 1) return `${amount(hours, 'hour')} left`
  return `${amount(Math.max(minutes, 1), 'minute')} left`
}

// ============================================================================
// COMPONENT
// ============================================================================

const urgencyStyles: Record<ReturnType<typeof getDeadlineUrgency>, string> = {
  passed: 'text-[var(--text-danger)]',
  urgent: 'text-[var(--text-warn)]',
  soon: 'text-[var(--text-muted)]',
  normal: 'text-[var(--text-muted)]',
}

/**
 * How long is left, in plain words: muted, amber within 2 days; once passed, red, or for a plain deadline the day it was due, muted. Used for confirmation_deadline, planning_sections.vote_deadline,
 * waitlist offer expiry and booking cancellation_deadline. `compact` and `size` are accepted and look the same.
 */
export const Deadline = forwardRef<HTMLSpanElement, DeadlineProps>(
  ({ date, kind = 'deadline', compact: _compact, size: _size, className = '', ...props }, ref) => {
    const now = useNow().getTime() // this ticks on its own, so "3 hours left" moves and it turns "passed" on time
    return (
      <span ref={ref} className={`text-meta font-medium ${urgencyStyles[kind === 'deadline' && getDeadlineUrgency(date, now) === 'passed' ? 'soon' : getDeadlineUrgency(date, now)]} ${className}`.trim()} {...props}>
        {formatDeadlineLabel(date, kind, now)}
      </span>
    )
  }
)

Deadline.displayName = 'Deadline'
