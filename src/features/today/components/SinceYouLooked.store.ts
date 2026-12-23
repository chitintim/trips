/**
 * The pictures this phone keeps for "New since …" (`trips.seen.<user>.<trip>`, wiped at sign-out with everything under `trips.`), and the watch that
 * keeps what the person did here themselves out of the list.
 */
import type { QueryClient } from '@tanstack/react-query'
import { queryKeys } from '../../../lib/queries/queryKeys'
import { PICTURE_VERSION, applyOwnChange, buildParts, type TripPicture, type TripPictureParts } from '../lib/tripDiff'

export const SEEN_PREFIX = 'trips.seen.'
export const seenKey = (userId: string, tripId: string) => `${SEEN_PREFIX}${userId}.${tripId}`

export interface Seen {
  at: number
  picture: TripPicture
}

/** Null when there is none, when it cannot be read, or when it is of another version (thrown away, not compared). */
export function readSeen(key: string): Seen | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Seen | null
    return value && typeof value.at === 'number' && value.picture?.v === PICTURE_VERSION && value.picture.parts ? value : null
  } catch {
    return null
  }
}

/** False when the device will not keep it. */
export function writeSeen(key: string, seen: Seen): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(seen))
    return true
  } catch {
    return false
  }
}

export const hasSeen = (key: string): boolean => {
  try {
    return localStorage.getItem(key) !== null
  } catch {
    return false
  }
}

function storedKeys(): Array<{ key: string; userId: string; tripId: string }> {
  try {
    const out = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(SEEN_PREFIX)) continue
      const [userId, tripId] = key.slice(SEEN_PREFIX.length).split('.')
      if (userId && tripId) out.push({ key, userId, tripId })
    }
    return out
  } catch {
    return []
  }
}

function partsFromCache(client: QueryClient, userId: string, tripId: string): Partial<TripPictureParts> {
  const get = <T>(key: readonly unknown[]) => client.getQueryData<T>(key)
  return buildParts({
    userId,
    trip: get(queryKeys.tripDetail(tripId)),
    participants: get(queryKeys.participants(tripId)),
    sections: get(queryKeys.sections(tripId)),
    votes: get(queryKeys.votes(tripId)),
    events: get(queryKeys.timeline(tripId)),
    bookings: get(queryKeys.bookings(tripId)),
    expenses: get<{ expenses: Parameters<typeof buildParts>[0]['expenses'] }>(queryKeys.expenses(tripId))?.expenses,
    settlements: get(queryKeys.settlements(tripId)),
    notes: get(queryKeys.notes(tripId)),
  })
}

export type OwnChange = { tripId: string; before: Partial<TripPictureParts>; after: Partial<TripPictureParts> }

const listeners = new Set<(change: OwnChange | null) => void>()
let pending = 0
/** True while something the person did here is still being saved: the list waits rather than showing their own change for a moment. */
export const ownChangePending = () => pending > 0
export function onOwnChange(listener: (change: OwnChange | null) => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const tell = (change: OwnChange | null) => listeners.forEach((l) => l(change))

const watched = new WeakSet<QueryClient>()

/**
 * Every save made in this tab, wherever on the trip it is made: the trip's data just before it and just after it, and only what differs between the two
 * is laid over the stored picture. So the person is never told about their own change, and still is about everybody else's.
 */
export function watchOwnChanges(client: QueryClient): void {
  if (watched.has(client)) return
  watched.add(client)
  const before = new Map<number, Array<{ key: string; userId: string; tripId: string; parts: Partial<TripPictureParts> }>>()

  const finish = async (mutationId: number, saved: boolean) => {
    const taken = before.get(mutationId)
    if (!taken) return
    before.delete(mutationId)
    const lay = () => {
      for (const t of taken) {
        const after = partsFromCache(client, t.userId, t.tripId)
        const seen = readSeen(t.key)
        if (seen) writeSeen(t.key, { ...seen, picture: applyOwnChange(seen.picture, t.parts, after) })
        tell({ tripId: t.tripId, before: t.parts, after })
      }
    }
    try {
      if (saved && taken.length > 0) {
        // At once (most saves have read the data again by now): the app may be closed or left the next moment.
        lay()
        await new Promise((resolve) => setTimeout(resolve, 0))
        // What the save marked as out of date but nobody is showing is read again now, or the person's own change would surface later as news.
        for (const t of taken) {
          await client.refetchQueries({ queryKey: queryKeys.trip(t.tripId), predicate: (q) => q.state.isInvalidated }, { cancelRefetch: false }).catch(() => undefined)
        }
        lay()
      }
    } finally {
      pending -= 1
      tell(null)
    }
  }

  client.getMutationCache().subscribe((event) => {
    if (event.type === 'added') {
      // 'added' comes before the optimistic update, so this is the trip as it was.
      pending += 1
      before.set(
        event.mutation.mutationId,
        storedKeys().map((k) => ({ ...k, parts: partsFromCache(client, k.userId, k.tripId) }))
      )
      tell(null)
    } else if (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'error')) {
      void finish(event.mutation.mutationId, event.action.type === 'success')
    }
  })
}
