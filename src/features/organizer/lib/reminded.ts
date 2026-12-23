/** Who was sent a hand-written reminder today (this device's day), read from the trip's activity. */
import { localDateToYmd } from '../../../lib/time'
import type { ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'

export interface RemindedToday {
  /** The organiser who shared it. */
  by: string | null
}

export function remindedToday(entries: ReadonlyArray<Pick<ActivityFeedEntry, 'verb' | 'entity' | 'actor' | 'created_at'>>, today: string): Map<string, RemindedToday> {
  const out = new Map<string, RemindedToday>()
  for (const e of entries) {
    if (e.verb !== 'nudge_drafted' || !e.created_at || localDateToYmd(new Date(e.created_at)) !== today) continue
    const id = (e.entity as { id?: string } | null)?.id
    if (!id) continue
    // Mine wins: "You reminded Priya today".
    if (!out.has(id)) out.set(id, { by: e.actor })
  }
  return out
}
