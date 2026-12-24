// The trip itself, as the tidy-up's model is given it. Pure, so the undecided-dates test checks the real shape.

import { modelDates } from '../_shared/tripDates.ts'

export interface SnapshotTripRow { name: string; location: string | null; start_date: string; end_date: string; base_currency: string | null; chase_settings?: unknown }

export function tripForSnapshot(row: SnapshotTripRow) {
  const dates = modelDates(row)
  return {
    name: row.name,
    location: row.location,
    ...(dates ? { start_date: row.start_date, end_date: row.end_date } : { dates: 'not decided yet: give nothing a date or a weekday' }),
    base_currency: row.base_currency,
  }
}
