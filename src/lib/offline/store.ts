/** Reading, writing and throwing away saved copies. */
import { dbDelete, dbGet, dbKeys, dbPut } from './db'
import { KEPT_FILES_CACHE } from './savedCopy'
import { savedGeneration } from './forget'
import { readStoredUser } from '../auth/storedSession'
import { copyKey, copySize, MAX_AGE_MS, MAX_COPY_BYTES, MAX_TRIP_COPIES, usableCopy, type SavedCopy } from './record'

/** This person's copy, or null: none, unreadable, another version, too old. */
export async function readCopy(userId: string, tripId: string): Promise<SavedCopy | null> {
  const copy = await dbGet<SavedCopy>(copyKey(userId, tripId))
  if (usableCopy(copy, userId, tripId)) return copy
  if (copy) await dbDelete(copyKey(userId, tripId))
  return null
}

let askedToPersist = false

export async function writeCopy(copy: SavedCopy): Promise<boolean> {
  if (copySize(copy) > MAX_COPY_BYTES) return false
  const generation = savedGeneration()
  // Signed out (here or in another tab) since this was put together: nothing is written.
  const stillTheirs = () => generation === savedGeneration() && readStoredUser()?.id === copy.userId
  if (!stillTheirs()) return false
  if (!(await dbPut(copyKey(copy.userId, copy.tripId), copy))) return false
  if (!stillTheirs()) {
    await dbDelete(copyKey(copy.userId, copy.tripId))
    return false
  }
  if (!askedToPersist) {
    askedToPersist = true
    void navigator.storage?.persist?.().catch(() => false)
  }
  await prune(copy.userId)
  return true
}

/** The trips opened last stay; copies older than 60 days and anybody else's go. */
export async function prune(userId: string, now: number = Date.now()): Promise<void> {
  const trips: SavedCopy[] = []
  for (const key of (await dbKeys()).map(String)) {
    const copy = await dbGet<SavedCopy>(key)
    if (!copy || copy.userId !== userId || now - copy.savedAt > MAX_AGE_MS) await dbDelete(key)
    else if (copy.tripId) trips.push(copy)
  }
  for (const copy of trips.sort((a, b) => b.openedAt - a.openedAt).slice(MAX_TRIP_COPIES)) await dropCopy(userId, copy.tripId, copy)
}

/** The paths of the booking files a copy points at. */
function filePaths(copy: SavedCopy): string[] {
  const rows = copy.queries.find((q) => q.queryKey[2] === 'bookings')?.data
  return Array.isArray(rows) ? rows.map((r: { document_url?: unknown }) => r?.document_url).filter((p): p is string => typeof p === 'string' && p.length > 0) : []
}

/** A trip's copy and its kept files. */
export async function dropCopy(userId: string, tripId: string, known?: SavedCopy | null): Promise<void> {
  const copy = known ?? (await dbGet<SavedCopy>(copyKey(userId, tripId)))
  if (!copy) return
  await dbDelete(copyKey(userId, tripId))
  const paths = filePaths(copy)
  if (!paths.length) return
  try {
    const cache = await caches.open(KEPT_FILES_CACHE)
    for (const request of await cache.keys()) {
      const url = decodeURIComponent(request.url)
      if (paths.some((p) => url.includes(p))) await cache.delete(request)
    }
  } catch {
    /* Cache Storage unavailable */
  }
}

/**
 * The codes are no longer this person's (`get_trip_essentials` answered null): the kept copy of them goes now, not at the next write, and so do
 * the trip's kept booking files.
 */
export async function dropCodes(userId: string, tripId: string): Promise<void> {
  const copy = await dbGet<SavedCopy>(copyKey(userId, tripId))
  if (copy) await dbPut(copyKey(userId, tripId), { ...copy, queries: copy.queries.filter((q) => q.queryKey[2] !== 'essentials') })
  try {
    const cache = await caches.open(KEPT_FILES_CACHE)
    for (const request of await cache.keys()) if (decodeURIComponent(request.url).includes(`/__kept-files/${tripId}/`)) await cache.delete(request)
  } catch {
    /* Cache Storage unavailable */
  }
}

/** The ids of the trips saved for this person. */
export async function savedTripIds(userId: string): Promise<string[]> {
  const prefix = copyKey(userId, '')
  return (await dbKeys()).map(String).filter((k) => k.startsWith(prefix) && k.length > prefix.length).map((k) => k.slice(prefix.length))
}
