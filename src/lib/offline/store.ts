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
  // Too old, another version, unreadable: it goes, and its booking files with it.
  if (copy) await dropCopy(userId, tripId)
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
    if (copy && copy.userId === userId && copy.tripId && now - copy.savedAt > MAX_AGE_MS) await dropCopy(userId, copy.tripId)
    else if (!copy || copy.userId !== userId || now - copy.savedAt > MAX_AGE_MS) await dbDelete(key)
    else if (copy.tripId) trips.push(copy)
  }
  for (const copy of trips.sort((a, b) => b.openedAt - a.openedAt).slice(MAX_TRIP_COPIES)) await dropCopy(userId, copy.tripId)
}

/** Deletes the kept booking files that `goes` names. */
async function dropFiles(goes: (url: string, request: Request, cache: Cache) => boolean | Promise<boolean>): Promise<void> {
  try {
    if (typeof caches === 'undefined') return
    const cache = await caches.open(KEPT_FILES_CACHE)
    for (const request of await cache.keys()) if (await goes(decodeURIComponent(request.url), request, cache)) await cache.delete(request)
  } catch {
    /* Cache Storage unavailable */
  }
}

/** The trips that have a kept file, copy or no copy (a file can be kept before the copy is written, or when the copy is too big to keep). */
async function tripsWithFiles(): Promise<string[]> {
  const ids = new Set<string>()
  await dropFiles((url) => {
    const id = /\/__kept-files\/([^/]+)\//.exec(url)?.[1]
    if (id) ids.add(id)
    return false
  })
  return [...ids]
}

/** A trip's copy and its kept files. */
export async function dropCopy(userId: string, tripId: string): Promise<void> {
  if (!tripId) return dbDelete(copyKey(userId, tripId)).then(() => {})
  await dbDelete(copyKey(userId, tripId))
  await dropFiles((url) => url.includes(`/__kept-files/${tripId}/`))
}

/** What is past its 60 days, when the app is opened: copies (and their files), and files kept that long ago. */
export async function sweepExpired(userId: string, now: number = Date.now()): Promise<void> {
  await prune(userId, now)
  await dropFiles(async (_url, request, cache) => {
    const at = Number((await cache.match(request))?.headers.get('x-kept-at'))
    return at > 0 && now - at > MAX_AGE_MS
  })
}

/**
 * The codes are no longer this person's (`get_trip_essentials` answered null): the kept copy of them goes now, not at the next write, and so do
 * the trip's kept booking files.
 */
export async function dropCodes(userId: string, tripId: string): Promise<void> {
  const copy = await dbGet<SavedCopy>(copyKey(userId, tripId))
  if (copy) await dbPut(copyKey(userId, tripId), { ...copy, queries: copy.queries.filter((q) => q.queryKey[2] !== 'essentials') })
  await dropFiles((url) => url.includes(`/__kept-files/${tripId}/`))
}

/** The ids of the trips saved for this person. */
export async function savedTripIds(userId: string): Promise<string[]> {
  const prefix = copyKey(userId, '')
  return (await dbKeys()).map(String).filter((k) => k.startsWith(prefix) && k.length > prefix.length).map((k) => k.slice(prefix.length))
}

/** Every trip with something kept on this phone for this person: a copy, or a file. */
export async function keptTripIds(userId: string): Promise<string[]> {
  return [...new Set([...(await savedTripIds(userId)), ...(await tripsWithFiles())])]
}
