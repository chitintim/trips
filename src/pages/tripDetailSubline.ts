import { effectiveTripStage } from '../lib/tripStage'
import { diffDays, formatDateRange, formatDateShort, formatDay, tripToday } from '../lib/time'
import { DATES_UNDECIDED, datesUndecided } from '../lib/tripDates'
import type { Trip } from '../types'
import type { Json } from '../types/database.types'

type SublineTrip = Pick<Trip, 'status' | 'start_date' | 'end_date'> & { time_zone?: string | null; chase_settings?: Json | null }

/** The trip's dates without the year, "24–31 Jan" or "28 Dec – 4 Jan": beside a countdown the year says nothing and costs a line. */
function shortRange(start: string, end: string): string {
  if (start === end) return formatDateShort(start)
  if (start.slice(0, 7) === end.slice(0, 7)) return `${formatDateShort(start).split(' ')[0]}–${formatDateShort(end)}`
  return `${formatDateShort(start)} – ${formatDateShort(end)}`
}

/**
 * The line under the trip's name on Plan, Money and People: "24–31 Jan · 16 days to go", "… · starts today", "Day 2 of 8 · Mon 25 Jan",
 * "7–14 Mar 2026 · Finished" (the year only once it is over). A string is the day on the trip's calendar; a Date is a moment, read on that calendar.
 */
export function tripDetailSubline(trip: SublineTrip, now: Date | string): string {
  // While the group is choosing, the stored dates are a placeholder.
  if (datesUndecided(trip)) return DATES_UNDECIDED
  const today = typeof now === 'string' ? now : tripToday(trip, now)
  if (effectiveTripStage(trip, today) === 'trip_completed') return `${formatDateRange(trip.start_date, trip.end_date)} · Finished`
  const range = shortRange(trip.start_date, trip.end_date)
  const toGo = diffDays(today, trip.start_date) ?? 0
  if (toGo === 0) return `${range} · starts today`
  if (toGo > 0) {
    // An organiser may mark a trip under way before its first day.
    if (trip.status === 'trip_ongoing') return `${range} · Happening now`
    return `${range} · ${toGo} ${toGo === 1 ? 'day' : 'days'} to go`
  }
  const day = 1 - toGo
  const days = (diffDays(trip.start_date, trip.end_date) ?? 0) + 1
  return `Day ${day} of ${days} · ${formatDay(today)}`
}
