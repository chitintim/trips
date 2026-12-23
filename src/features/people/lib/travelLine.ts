import { formatDay, formatTime } from '../../../lib/time/format'
import type { TimelineEvent } from '../../../types'
import { travelEventAirportCode, travelEventFlightRef, travelLegSummary } from './travelDetails'

/** "Arrive Sat 23 Jan, 09:15 local · BA 5 · NRT", for your own row and a person's sheet. */
export function travelLine(verb: 'Arrive' | 'Leave', e: TimelineEvent): string {
  return [`${verb} ${formatDay(e.event_date)}${e.start_time ? `, ${formatTime(e.start_time)} local` : ''}`, travelEventFlightRef(e), travelEventAirportCode(e), travelLegSummary(e)]
    .filter(Boolean)
    .join(' · ')
}
