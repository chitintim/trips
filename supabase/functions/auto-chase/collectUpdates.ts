// "Tell the group" (20261224100000): an organiser's short message about a change, carried INSIDE the daily email: never an email of its own, never
// a send of its own. Newest first, first in its trip's section, for messages under 48 hours old, once per person ever
// (chase:group_update:<update>:<user>:1). Not to the author, not to people who are out. Mutes, the reminder switch and quiet hours are applied by
// digest.ts like for everything else. It goes when the trip's bundled reminders are off, but not when the trip's emails are paused.
import { fetchAllIn } from '../_shared/fetchAll.ts'
import { wantsReminders } from '../_shared/paymentNoticeSwitches.ts'
import { emailLink } from './chaseEngine.ts'
import { isChaseableParticipant } from './chaseScope.ts'
import { makeItem } from './collectChase.ts'
import { firstNameOf, type UserRow } from './loaders.ts'
import type { ChaseItem, Db, ParticipantRow, TripCtx } from './types.ts'

export const GROUP_UPDATE_HOURS = 48

export interface UpdateRow { id: string; trip_id: string; author: string; body: string; created_at: string }

/** The messages still young enough to be told, for the trips whose emails are not paused. A database without the table has none. */
export async function loadUpdates(db: Db, now: Date, trips: readonly TripCtx[]): Promise<UpdateRow[]> {
  const ids = trips.filter((t) => !t.settings.paused).map((t) => t.id)
  if (ids.length === 0) return []
  const since = new Date(now.getTime() - GROUP_UPDATE_HOURS * 3600_000).toISOString()
  try {
    return await fetchAllIn<UpdateRow>(ids, (part, from, to) =>
      db.from('trip_updates').select('id, trip_id, author, body, created_at').in('trip_id', part).gt('created_at', since).order('id').range(from, to))
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    if (!/42P01|PGRST205|does not exist|schema cache/i.test(m)) console.warn('[auto-chase] messages to the group not read this run:', m.slice(0, 120))
    return []
  }
}

export function updateItems(
  updates: readonly UpdateRow[], appBaseUrl: string, trip: TripCtx, participants: ParticipantRow[], users: ReadonlyMap<string, UserRow>,
): ChaseItem[] {
  const out: ChaseItem[] = []
  const newestFirst = updates.filter((u) => u.trip_id === trip.id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
  for (const u of newestFirst) {
    const author = users.get(u.author)
    const name = author?.deleted_at ? 'Deleted member' : firstNameOf(author) ?? 'an organiser'
    const text = `From ${name}: ${u.body.replace(/\s+/g, ' ').trim()}`
    for (const p of participants.filter(isChaseableParticipant)) {
      // somebody who stopped reminders gets no line (and no "skipped" row for a message alone)
      if (p.user_id === u.author || !wantsReminders(users.get(p.user_id))) continue
      out.push(makeItem(trip, p.user_id, 'group_update', 'trip_update', u.id, text, emailLink(appBaseUrl, trip.id), {
        dedupeKey: `chase:group_update:${u.id}:${p.user_id}:1`,
        title: text.slice(0, 200),
      }))
    }
  }
  return out
}
