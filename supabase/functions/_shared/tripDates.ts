// Which dates a model may be given for a trip (review 143 item 12; security review S1). While the group is still choosing, the stored start and end are a
// placeholder: no screen shows them, and no model is given them or anything worked out from them. Every function that builds model input asks here.
// The app's twin of datesUndecided is src/lib/tripDates.ts.

export interface DatedTrip { start_date: string; end_date: string; chase_settings?: unknown }

export function datesUndecided(trip: { chase_settings?: unknown }): boolean {
  const settings = trip.chase_settings
  return !!settings && typeof settings === 'object' && !Array.isArray(settings) && (settings as Record<string, unknown>).dates_pending === true
}

/** The trip's first and last day (YYYY-MM-DD), or null while there are none to give. */
export function modelDates(trip: DatedTrip): { start: string; end: string } | null {
  return datesUndecided(trip) ? null : { start: trip.start_date.slice(0, 10), end: trip.end_date.slice(0, 10) }
}
