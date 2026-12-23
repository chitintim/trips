/** The shape of one saved copy, and the pure steps between it and the query cache. */
import { hydrate, hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { keptScope, scrub } from './allow'

/** Raise when a shape changes: a copy of another version is thrown away. */
export const COPY_VERSION = 1
export const MAX_COPY_BYTES = 5 * 1024 * 1024
export const MAX_TRIP_COPIES = 3
export const MAX_AGE_MS = 60 * 86_400_000

export interface KeptQuery {
  queryKey: QueryKey
  data: unknown
  dataUpdatedAt: number
}
export interface SavedCopy {
  v: number
  userId: string
  /** '' for the list of trips. */
  tripId: string
  /** The age of the DATA (ms): the oldest of the parts below, never the time of writing. */
  savedAt: number
  openedAt: number
  queries: KeptQuery[]
}

export const copyKey = (userId: string, tripId: string) => `${userId}/${tripId}`

/** The parts whose age is the copy's age. All must be there before a copy is written. */
const ANCHORS = ['detail', 'timeline', 'bookings', 'expenses']
export function anchorKeys(tripId: string): QueryKey[] {
  return tripId ? ANCHORS.map((d) => ['trip', tripId, d]) : [['trips']]
}

/** What the cache holds for this record now, scrubbed. Null while a part it cannot do without is missing. */
export function buildCopy(client: QueryClient, userId: string, tripId: string, now: number = Date.now()): SavedCopy | null {
  const ages: number[] = []
  for (const key of anchorKeys(tripId)) {
    const state = client.getQueryState(key)
    if (!state || state.data === undefined) return null
    ages.push(state.dataUpdatedAt)
  }
  const queries: KeptQuery[] = []
  for (const query of client.getQueryCache().getAll() as Query[]) {
    const scope = keptScope(query.queryKey, userId)
    if (!scope || (scope !== 'every' && scope.tripId !== tripId) || query.state.data === undefined) continue
    queries.push({ queryKey: query.queryKey, data: scrub(query.state.data), dataUpdatedAt: query.state.dataUpdatedAt })
  }
  return { v: COPY_VERSION, userId, tripId, savedAt: Math.min(...ages), openedAt: now, queries }
}

export function copySize(copy: SavedCopy): number {
  return new TextEncoder().encode(JSON.stringify(copy)).length
}

export function usableCopy(copy: SavedCopy | null, userId: string, tripId: string, now: number = Date.now()): copy is SavedCopy {
  return !!copy && copy.v === COPY_VERSION && copy.userId === userId && copy.tripId === tripId && now - copy.savedAt <= MAX_AGE_MS && Array.isArray(copy.queries)
}

/** Puts the copy into the cache, only where there is no data yet. Each query keeps the age it had. Returns what was put in. */
export function putBack(client: QueryClient, copy: SavedCopy): KeptQuery[] {
  const missing = copy.queries.filter((q) => client.getQueryData(q.queryKey) === undefined && keptScope(q.queryKey, copy.userId) !== null)
  hydrate(
    client,
    {
      mutations: [],
      queries: missing.map((q) => ({
        queryKey: q.queryKey,
        queryHash: hashKey(q.queryKey),
        state: {
          data: q.data, dataUpdatedAt: q.dataUpdatedAt, dataUpdateCount: 1, error: null, errorUpdatedAt: 0, errorUpdateCount: 0,
          fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false, status: 'success' as const, fetchStatus: 'idle' as const,
        },
      })),
    },
    // Not dropped after five quiet minutes: with no signal there is nothing to fetch it again from.
    { defaultOptions: { queries: { gcTime: Infinity } } },
  )
  return missing
}
