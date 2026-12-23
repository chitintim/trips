/** The last things opened from search on this trip, on this device. Only which things, never their words. The `trips.` prefix is wiped on sign-out. */
const MAX = 5

export const recentKey = (userId: string, tripId: string) => `trips.search.recent.${userId}.${tripId}`

export function readRecent(userId: string | undefined, tripId: string): string[] {
  if (!userId) return []
  try {
    const saved = JSON.parse(window.localStorage.getItem(recentKey(userId, tripId)) ?? '[]') as unknown
    return Array.isArray(saved) ? saved.filter((k): k is string => typeof k === 'string').slice(0, MAX) : []
  } catch {
    return []
  }
}

export function rememberRecent(userId: string | undefined, tripId: string, key: string): void {
  if (!userId) return
  try {
    window.localStorage.setItem(recentKey(userId, tripId), JSON.stringify([key, ...readRecent(userId, tripId).filter((k) => k !== key)].slice(0, MAX)))
  } catch {
    /* blocked storage: nothing is remembered */
  }
}
