/**
 * One network read shared by callers that ask for it at the same moment (W3-D, FE-3).
 *
 * Two screens sometimes need the same rows under different cache keys (the trip's people, with and without the ones who left; the trip's settlements, which
 * the expenses read also returns). Each keeps its own cache entry, so optimistic updates and invalidation work exactly as before, but when both queries start
 * together the second waits for the first read instead of sending its own.
 *
 * Only a read that started a moment ago (JOIN_WINDOW_MS, the gap between two queries that mount in the same render) is joined. A later call always starts a fresh
 * request, so a refetch after a save can never be handed rows that were read before the save.
 */
export const JOIN_WINDOW_MS = 25

const recent = new Map<string, { startedAt: number; promise: Promise<unknown> }>()

export function sharedRead<T>(name: string, read: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const running = recent.get(name)
  if (running && now - running.startedAt <= JOIN_WINDOW_MS) return running.promise as Promise<T>
  const promise = read()
  const entry = { startedAt: now, promise }
  recent.set(name, entry)
  const forget = () => {
    if (recent.get(name) === entry) recent.delete(name)
  }
  promise.then(forget, forget)
  return promise
}
