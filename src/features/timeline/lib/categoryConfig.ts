/**
 * The icon and name of each kind of timeline event. The icon is one of the app's drawn ones (components/ui/Icon); no kind has a colour of its own.
 */
import { formatTime as formatClock } from '../../../lib/time/format'
import type { IconName } from '../../../components/ui'
import type { TimelineEventCategory } from '../../../types'

export interface CategoryStyle {
  icon: IconName
  label: string
}

export const CATEGORY_CONFIG: Record<TimelineEventCategory, CategoryStyle> = {
  flight: { icon: 'plane', label: 'Flight' },
  accommodation: { icon: 'bed', label: 'Accommodation' },
  transport: { icon: 'car', label: 'Transport' },
  activity: { icon: 'ticket', label: 'Activity' },
  dining: { icon: 'food', label: 'Dining' },
  transfer: { icon: 'bus', label: 'Transfer' },
  meeting_point: { icon: 'pin', label: 'Meeting point' },
  free_time: { icon: 'today', label: 'Free time' },
  other: { icon: 'pin', label: 'Other' },
}

export const CATEGORY_OPTIONS: { value: TimelineEventCategory; label: string }[] = (
  Object.keys(CATEGORY_CONFIG) as TimelineEventCategory[]
).map((value) => ({ value, label: CATEGORY_CONFIG[value].label }))

/** A stored "HH:MM[:SS]" time the app's one way: 24-hour, e.g. "14:30". */
export function formatTime(time: string | null): string {
  return formatClock(time)
}

/**
 * Human time-range display for an event: "All day", "14:30", or
 * "14:30 - 16:00". Overnight events (end_time < start_time, calendar
 * edge case #4, UX_REDESIGN.md Part 3) are assumed to continue into the
 * next day rather than treated as a data error, and labeled accordingly —
 * see calendarEdgeCases.ts's `isOvernightEvent` for the pure predicate this
 * mirrors.
 */
export function formatTimeRange(allDay: boolean | null, startTime: string | null, endTime: string | null): string {
  if (allDay) return 'All day'
  if (!startTime) return ''
  if (!endTime) return formatTime(startTime)
  const overnight = endTime < startTime
  return `${formatTime(startTime)} - ${formatTime(endTime)}${overnight ? ', next day' : ''}`
}
