import { isTripFinished } from '../../../lib/answers/answers'
import type { Trip } from '../../../types'
import { parseChaseSettings } from './chaseSettings'

export const dismissKey = (tripId: string) => `reminders-card-dismissed:${tripId}`

function wasDismissed(tripId: string): boolean {
  try {
    return localStorage.getItem(dismissKey(tripId)) === '1'
  } catch {
    return false
  }
}

/** Whether "Reminders are off … Turn on?" (or "paused … Resume?") is on the page. While it is, its button is the page's one filled button. */
export function remindersCardShows(trip: Trip): boolean {
  const settings = parseChaseSettings(trip.chase_settings)
  return !isTripFinished(trip) && !wasDismissed(trip.id) && (!settings.enabled || settings.paused)
}
