// Travel window: people travel up to a week either side of the trip. Pure.
// A twin lives at supabase/functions/_shared/tripWindow.ts (kept identical by the drift check).
// All date maths is on YYYY-MM-DD strings (lib/time), so local time zones never shift a day.

import { addDays, diffDays, isYmd } from './time/ymd.ts'

export const TRAVEL_WINDOW_DAYS = 7

export type TripDatePlace = 'way_before' | 'before' | 'during' | 'after' | 'way_after'
export interface TripDateInfo { place: TripDatePlace; daysOutside: number; inWindow: boolean }

export { addDays }

export function travelWindow(start: string, end: string): { start: string; end: string } {
  return { start: addDays(start, -TRAVEL_WINDOW_DAYS), end: addDays(end, TRAVEL_WINDOW_DAYS) }
}

export function placeDate(date: string, start: string, end: string): TripDateInfo {
  const fromStart = diffDays(start, date)
  const fromEnd = diffDays(end, date)
  if (fromStart === null || fromEnd === null) return { place: 'during', daysOutside: 0, inWindow: true }
  if (fromStart < 0) {
    const daysOutside = -fromStart
    const inWindow = daysOutside <= TRAVEL_WINDOW_DAYS
    return { place: inWindow ? 'before' : 'way_before', daysOutside, inWindow }
  }
  if (fromEnd > 0) {
    const inWindow = fromEnd <= TRAVEL_WINDOW_DAYS
    return { place: inWindow ? 'after' : 'way_after', daysOutside: fromEnd, inWindow }
  }
  return { place: 'during', daysOutside: 0, inWindow: true }
}

export function isBeyondTravelWindow(date: string | null | undefined, start: string, end: string): boolean {
  if (!date) return false
  const { place } = placeDate(date, start, end)
  return place === 'way_before' || place === 'way_after'
}

export function dayHeaderLabel(date: string, start: string, end: string): string {
  const { place } = placeDate(date, start, end)
  if (place === 'way_before' || place === 'before') return 'Before the trip'
  if (place === 'way_after' || place === 'after') return 'After the trip'
  const n = diffDays(start, date)
  return n === null ? 'Day 1' : `Day ${n + 1}`
}

export function shortDayLabel(date: string, start: string, end: string): string {
  const { place } = placeDate(date, start, end)
  if (place === 'way_before' || place === 'before') return 'Before'
  if (place === 'way_after' || place === 'after') return 'After'
  return dayHeaderLabel(date, start, end)
}

export function dateNote(date: string, start: string, end: string): { tone: 'neutral' | 'check'; text: string } | null {
  const { place, daysOutside } = placeDate(date, start, end)
  if (place === 'during') return null
  const before = place === 'before' || place === 'way_before'
  const beyond = place === 'way_before' || place === 'way_after'
  const n = daysOutside
  if (beyond) {
    return {
      tone: 'check',
      text: before
        ? `${n} days before the trip starts. Check the date is right.`
        : `${n} days after the trip ends. Check the date is right.`,
    }
  }
  if (before) {
    return { tone: 'neutral', text: n === 1 ? 'The day before the trip starts.' : `${n} days before the trip starts.` }
  }
  return { tone: 'neutral', text: n === 1 ? 'The day after the trip ends.' : `${n} days after the trip ends.` }
}

// All trip days, plus a continuous run out to the furthest in-window item date on each side,
// plus each beyond-window item date on its own (not filled in); sorted, unique.
export function boardDays(itemDates: string[], start: string, end: string): string[] {
  if (!isYmd(start) || !isYmd(end) || end < start) return Array.from(new Set(itemDates.filter(isYmd))).sort()
  let lo = start
  let hi = end
  const extra = new Set<string>()
  for (const d of itemDates) {
    const info = placeDate(d, start, end)
    if (info.place === 'before' && d < lo) lo = d
    else if (info.place === 'after' && d > hi) hi = d
    else if (info.place === 'way_before' || info.place === 'way_after') extra.add(d)
  }
  const out = new Set<string>(extra)
  for (let d = lo; d <= hi; d = addDays(d, 1)) out.add(d)
  return Array.from(out).sort()
}
