/**
 * Date-derived presets (UX_REDESIGN.md Part 3 "Date-derived presets
 * (rendered, not stored)"): pure computation of system rows the Plan board
 * shows alongside real PlanItems, WITHOUT ever writing them to the
 * database. Every derived row disappears the instant a real event exists
 * that "covers" it (materialize, or the organizer adds the same thing by
 * hand) — dedup is by `metadata.derived_key` on `trip_timeline_events`
 * (see `materializedDerivedKeys` below and `MATERIALIZE_METADATA_FIELD`).
 *
 * Inputs are exactly what's already loaded for the Plan board (trip,
 * bookings, timeline events) — no new queries. Every function here is
 * deterministic given its inputs (no Date.now()), so this module is fully
 * unit-testable without mounting React or touching Supabase.
 */
import { generateDateRange } from '../../timeline/lib/dayGrouping'
import type { DerivedMilestone } from './planList'

// The derivation itself lives in planList.ts, shared with the assistant's get_plan.
export {
  MATERIALIZE_METADATA_FIELD,
  readDerivedKey,
  materializedDerivedKeys,
  isLiveBooking,
  bookingLooksLikeAccommodation,
  bookingLooksLikeFlight,
  bookingStayEnd,
  deriveMilestones,
  type DerivedMilestone,
  type DerivedMilestoneKind,
  type DeriveMilestonesInput,
  type PlanBooking,
} from './planList'

/** Groups non-span milestones by their single date, and returns spans separately (spans render once, banner-style, above/below their covered days rather than being duplicated into every day's bucket). */
export function groupDerivedMilestones(milestones: DerivedMilestone[]): {
  byDate: Map<string, DerivedMilestone[]>
  spans: DerivedMilestone[]
} {
  const byDate = new Map<string, DerivedMilestone[]>()
  const spans: DerivedMilestone[] = []
  for (const m of milestones) {
    if (m.isSpan) {
      spans.push(m)
      continue
    }
    const list = byDate.get(m.date) ?? []
    list.push(m)
    byDate.set(m.date, list)
  }
  return { byDate, spans }
}

/** True when a span milestone covers the given date (inclusive), for "does this banner show above today's group". */
export function spanCoversDate(span: DerivedMilestone, date: string): boolean {
  return date >= span.date && date <= span.endDate
}

/**
 * Day-N-of-M label (unifies the partial "Day N" logic in dayGrouping.ts
 * with a total-days figure for the "Day N of M" wording UX_REDESIGN Part 3
 * asks for). Returns null when `date` falls outside the trip's dates
 * (days before or after the trip use dayGrouping's "Before the trip"/"After the trip" label
 * instead — this function is only for in-range days).
 */
export function dayNofM(date: string, tripStartDate: string, tripEndDate: string): { n: number; m: number } | null {
  if (date < tripStartDate || date > tripEndDate) return null
  const allDays = generateDateRange(tripStartDate, tripEndDate)
  const n = allDays.indexOf(date) + 1
  if (n <= 0) return null
  return { n, m: allDays.length }
}

/** Progress fraction (0..1) through an ongoing trip, for a Today-hero progress indicator. Null when trip hasn't started or has ended. */
export function tripProgressFraction(today: string, tripStartDate: string, tripEndDate: string): number | null {
  const dm = dayNofM(today, tripStartDate, tripEndDate)
  if (!dm) return null
  if (dm.m <= 1) return 1
  return (dm.n - 1) / (dm.m - 1)
}
