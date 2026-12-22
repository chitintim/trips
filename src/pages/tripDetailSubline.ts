import { effectiveTripStage } from '../lib/tripStage'
import { diffDays, formatDateRange, formatDay, tripToday } from '../lib/time'
import type { Trip } from '../types'

type SublineTrip = Pick<Trip, 'status' | 'start_date' | 'end_date'> & { time_zone?: string | null }

/**
 * The line under the trip's name on Plan, Money and People: "24–31 Jan 2027 · 16 days to go", "… · starts today", "Day 2 of 8 · Mon 25 Jan",
 * "7–14 Mar 2026 · Finished". A string is the day on the trip's calendar; a Date is a moment, read on that calendar.
 */
export function tripDetailSubline(trip: SublineTrip, now: Date | string): string {
  const today = typeof now === 'string' ? now : tripToday(trip, now)
  const range = formatDateRange(trip.start_date, trip.end_date)
  if (effectiveTripStage(trip, today) === 'trip_completed') return `${range} · Finished`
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
