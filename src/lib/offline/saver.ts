/**
 * Writes the saved copy while a page is open (2 s after its queries settle, at most every 30 s, and when the page is hidden), and deletes a
 * trip's copy when fresh data says the person is no longer on it.
 */
import type { QueryCacheNotifyEvent, QueryClient } from '@tanstack/react-query'
import { savedCopyAt } from './savedCopy'
import { buildCopy } from './record'
import { dropCodes, dropCopy, savedTripIds, writeCopy } from './store'

export const SETTLE_MS = 2_000
export const MIN_BETWEEN_MS = 30_000

type Member = { user_id?: string }

/** Whether this person is on the trip, by what is in the cache; null while not known. */
function onTrip(client: QueryClient, tripId: string, userId: string): boolean | null {
  const rows = client.getQueryData<Member[]>(['trip', tripId, 'participants'])
  return rows ? rows.some((p) => p.user_id === userId) : null
}

/** Fresh answers that mean "not yours any more". */
export function dropWhenLost(event: QueryCacheNotifyEvent, userId: string): void {
  if (event.type !== 'updated') return
  const key = event.query.queryKey as readonly unknown[]
  const action = event.action
  if (action.type === 'error') {
    // the trip read by id answers "no rows" when it is gone or may no longer be seen
    if (key[0] === 'trip' && key[2] === 'detail' && (action.error as { code?: string } | null)?.code === 'PGRST116') void dropCopy(userId, key[1] as string)
    return
  }
  if (action.type !== 'success' || action.manual) return
  const data = event.query.state.data
  if (key[0] === 'trip' && key[2] === 'essentials' && data === null) void dropCodes(userId, key[1] as string)
  else if (key[0] === 'trip' && key[2] === 'participants' && key.length === 3 && Array.isArray(data)) {
    if (!(data as Member[]).some((p) => p.user_id === userId)) void dropCopy(userId, key[1] as string)
  } else if (key[0] === 'trips' && key.length === 1 && Array.isArray(data)) {
    const mine = new Set((data as { id: string; is_member?: boolean }[]).filter((t) => t.is_member !== false).map((t) => t.id))
    void savedTripIds(userId).then((ids) => Promise.all(ids.filter((id) => !mine.has(id)).map((id) => dropCopy(userId, id))))
  }
}

export interface SaverDeps {
  client: QueryClient
  userId: string
  /** '' for the list of trips. */
  tripId: string
}

/** Starts saving for one page; returns the function that stops it (writing once more if something is waiting). */
export function startSaving({ client, userId, tripId }: SaverDeps): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let writtenAt = 0
  let dirty = false

  const mine = (key: readonly unknown[]) => key[0] === 'trips' || (!!tripId && key[0] === 'trip' && key[1] === tripId)
  const write = () => {
    // Never while a saved copy is on screen: that would date yesterday's plan as fresh.
    if (!dirty || savedCopyAt() !== null) return
    if (tripId && onTrip(client, tripId, userId) !== true) return
    const copy = buildCopy(client, userId, tripId)
    // A trip page writes the list of trips as well, when it has one (one after the other: each write tidies what is there).
    const list = tripId ? buildCopy(client, userId, '') : null
    if (!copy) return
    dirty = false
    writtenAt = Date.now()
    void writeCopy(copy).then(() => (list ? writeCopy(list) : false))
  }
  const schedule = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (client.isFetching({ predicate: (q) => mine(q.queryKey) })) return schedule()
      write()
    }, Math.max(SETTLE_MS, writtenAt + MIN_BETWEEN_MS - Date.now()))
  }
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    dropWhenLost(event, userId)
    if (event.type === 'updated' && event.action.type === 'success' && mine(event.query.queryKey)) {
      dirty = true
      schedule()
    }
  })
  const onHide = () => { if (document.visibilityState === 'hidden') write() }
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', write)
  // What is already in the cache counts (the list, seen before).
  if (client.getQueryData(tripId ? ['trip', tripId, 'detail'] : ['trips']) !== undefined) {
    dirty = true
    schedule()
  }
  return () => {
    if (timer) clearTimeout(timer)
    unsubscribe()
    document.removeEventListener('visibilitychange', onHide)
    window.removeEventListener('pagehide', write)
    write()
  }
}
