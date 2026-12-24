/**
 * Dates the group is still choosing (review 143 item 12). While `chase_settings.dates_pending` is set, the trip's stored start and end are a
 * placeholder: no screen shows them, or counts down to them.
 */
import type { Json } from '../types/database.types'

export const DATES_UNDECIDED = 'Dates not decided yet'

export interface DatesPendingState {
  pending: boolean
  sectionId: string | null
}

export function parseDatesPending(raw: Json | null | undefined): DatesPendingState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { pending: false, sectionId: null }
  const r = raw as Record<string, unknown>
  return {
    pending: r.dates_pending === true,
    sectionId: typeof r.dates_section_id === 'string' ? r.dates_section_id : null,
  }
}

export function datesUndecided(trip: { chase_settings?: Json | null }): boolean {
  return parseDatesPending(trip.chase_settings).pending
}
