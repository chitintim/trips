/**
 * Where the trip screen was entered, so its Back arrow can return to wherever the person came from (the dashboard)
 * even after they moved through several tabs and sheets.
 *
 * The router numbers every entry it adds (`history.state.idx`). The entry the trip was reached at is remembered in
 * session storage so a refresh on a later tab does not forget it.
 */

const ARRIVAL_KEY = 'trips.tripArrival'

interface ArrivalRecord {
  tripId: string
  idx: number
}

function currentIndex(): number {
  const state = window.history.state as { idx?: unknown } | null
  return typeof state?.idx === 'number' ? state.idx : 0
}

function wasReload(): boolean {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    return nav?.type === 'reload'
  } catch {
    return false
  }
}

/** The history index the person arrived at this trip with. Call once when the trip screen mounts. */
export function rememberTripArrival(tripId: string): number {
  const idx = currentIndex()
  try {
    if (wasReload()) {
      const saved = JSON.parse(window.sessionStorage.getItem(ARRIVAL_KEY) ?? 'null') as ArrivalRecord | null
      if (saved && saved.tripId === tripId && saved.idx <= idx) return saved.idx
    }
    window.sessionStorage.setItem(ARRIVAL_KEY, JSON.stringify({ tripId, idx } satisfies ArrivalRecord))
  } catch {
    /* blocked storage: fall back to "arrived here" */
  }
  return idx
}

/**
 * How many entries to step back to leave the trip, or `null` when the trip was the first thing opened (nothing of ours
 * to go back to: the caller replaces the address with the dashboard instead).
 * `sheetEntries` is the number of open sheets that own a history entry.
 */
export function stepsBackToLeave(arrivalIdx: number, currentIdx: number, sheetEntries: number): number | null {
  if (arrivalIdx <= 0) return null
  return Math.max(1, currentIdx - arrivalIdx + sheetEntries + 1)
}

export function currentHistoryIndex(): number {
  return currentIndex()
}
