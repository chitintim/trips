import { formatDay } from '../../../lib/time'
import type { TimelineEvent } from '../../../types'
import { isOwnTravelRow } from './myTravel'

/** A short fingerprint of the caller's own travel rows (ids and last-updated times), so a saved draft can tell whether it is out of date. */
export function travelFingerprint(events: TimelineEvent[], userId: string): string {
  return events
    .filter((e) => isOwnTravelRow(e, userId))
    .map((e) => `${e.id}@${e.updated_at ?? ''}`)
    .sort()
    .join('|')
}

/**
 * Whether to start the form from a stored draft or from the live record. A draft wins only when it was built on the
 * same saved travel as now AND it really differs from the live form; an untouched auto-saved draft, or one based on
 * travel that has since changed, is dropped.
 */
export function decideTravelSeed(draft: { basedOn: string } | null, liveFingerprint: string, draftDiffersFromLive: boolean): 'draft' | 'live' {
  if (!draft) return 'live'
  if (draft.basedOn !== liveFingerprint) return 'live'
  return draftDiffersFromLive ? 'draft' : 'live'
}

/** A time in the small hours is easy to file under the wrong day (a landing "late on the 23rd" at 00:45 is on the 24th): say which day it means. */
export function justAfterMidnight(date: string, time: string): string | null {
  if (!date || !time || time >= '04:00') return null
  return `${time.slice(0, 5)} is just after midnight at the start of ${formatDay(date)}. If you mean late that night, pick the next day.`
}
