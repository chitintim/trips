// NOW / NEXT for the Today screen: which plan item is happening now, and which is next. Pure: the clock is an argument (use `tripWallClock(trip, useNow())`
// from src/lib/time, so it is the trip's own wall clock and it moves on by itself).
//
// What was wrong: an all-day item (a hotel, "Alice arrives" saved without a time) sorts first on its day and has no start time, so the scan stopped on it as
// "NEXT" and never looked at the timed items after it: NOW was never shown on any day with an all-day item. All-day and untimed items are not "now" and are
// not "next" (they have no moment); only timed ones are scanned.
import type { PlanItem } from './planItems'

export interface WallClockNow {
  /** The trip's calendar date right now, YYYY-MM-DD. */
  date: string
  /** The trip's wall-clock time right now, HH:MM. */
  time: string
}

export interface NowNext {
  now: PlanItem | null
  next: PlanItem | null
}

const hhmm = (t: string | null) => (t ?? '').slice(0, 5)

/** The calendar day before `date` (YYYY-MM-DD), by plain arithmetic: no time zone involved. */
function dayBefore(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d - 1))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}

export function pickNowNext(items: ReadonlyArray<PlanItem>, clock: WallClockNow): NowNext {
  const timed = items
    .filter((i) => (i.stage === 'decided' || i.stage === 'booked') && !!i.date && !i.allDay && !!i.startTime)
    .sort((a, b) => (a.date! + hhmm(a.startTime)).localeCompare(b.date! + hhmm(b.startTime)))
  const yesterday = dayBefore(clock.date)
  const nowTime = clock.time.slice(0, 5)

  let now: PlanItem | null = null
  let next: PlanItem | null = null
  for (const item of timed) {
    const date = item.date!
    const start = hhmm(item.startTime)
    const end = hhmm(item.endTime)
    const overnight = !!end && end < start
    // Started yesterday and runs past midnight: still going until its end time today.
    if (date === yesterday && overnight && end > nowTime) { now = item; continue }
    if (date < clock.date) continue
    if (date === clock.date && start <= nowTime) {
      // Started already: it is "now" unless it has plainly ended (an overnight one runs on into tomorrow).
      if (!end || overnight || end > nowTime) now = item
      continue
    }
    next = item
    break
  }
  return { now, next }
}
