/** What the new-trip wizard sends to `create_trip_v2`: the trip and, for "let the group choose", the dates question's ranges. */
import type { TripFields, DatePollInput } from '../../../lib/queries/atomicSaves'
import { readMoneyBox } from '../../../lib/money/moneyBox'

export interface NewTripForm {
  name: string
  location: string
  datesMode: string
  startDate: string
  endDate: string
  /** Complete candidate ranges (used when the group chooses). */
  candidates: ReadonlyArray<{ start: string; end: string }>
  estimatedCost: string
  costCurrency: string
  isPublic: boolean
  timeZone: string | null | undefined
}

export function buildNewTrip(f: NewTripForm, rangeTitle: (start: string, end: string) => string): { trip: TripFields; datePoll: DatePollInput | null } {
  // Trip dates: fixed, or the EARLIEST candidate range as placeholder.
  const sorted = [...f.candidates].sort((a, b) => a.start.localeCompare(b.start))
  const fixed = f.datesMode === 'fixed'
  const cost = readMoneyBox(f.estimatedCost, f.costCurrency).value
  return {
    trip: {
      name: f.name.trim(),
      location: f.location.trim(),
      start_date: fixed ? f.startDate : sorted[0].start,
      end_date: fixed ? f.endDate : sorted[0].end,
      status: 'gathering_interest',
      is_public: f.isPublic,
      time_zone: f.timeZone || null,
      ...(cost != null && cost > 0 ? { estimated_accommodation_cost: cost, accommodation_cost_currency: f.costCurrency } : {}),
    },
    datePoll: f.datesMode === 'vote' ? { ranges: sorted.map((r) => ({ start: r.start, end: r.end, title: rangeTitle(r.start, r.end) })) } : null,
  }
}
