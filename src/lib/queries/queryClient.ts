import { QueryCache, QueryClient, MutationCache } from '@tanstack/react-query'
import { reportError } from '../reportError'

// Known-benign noise from React Query's global error hooks: failures that
// are expected in normal operation and don't indicate a bug, so reporting
// them would just flood client_errors (e.g. on every logout). Deliberately
// conservative per the 2026-07-10 incident review -- report everything
// EXCEPT these, rather than trying to guess every noisy pattern up front.
// Extend this list as real noise turns up in the client_errors table.
const BENIGN_QUERY_ERROR_PATTERNS = [
  // GoTrue's error when a query/mutation runs during a logout race and
  // there's no session left to read -- matches the same substring useAuth.ts
  // already treats as benign (src/hooks/useAuth.ts).
  /auth session missing/i,
]

function isBenignQueryError(error: unknown): boolean {
  // record_payment asking "is it the same one?" is a question for the person, not a fault
  if ((error as { hint?: unknown } | null)?.hint === 'possible_duplicate') return true
  const message = error instanceof Error ? error.message : String(error)
  return BENIGN_QUERY_ERROR_PATTERNS.some((pattern) => pattern.test(message))
}

/**
 * A single row asked for by an id or code from an address, and the database says there is none: deleted, never there, or not this person's to see. The screen
 * says "we can't find it", which is the right answer and not a fault. Only for a query that says so (`meta: { mayBeGone: true }`): anywhere else a missing row
 * (the person's own profile, the row just written) is a real fault. Two or more rows (same code) is one too.
 */
function isGone(error: unknown): boolean {
  const e = error as { code?: unknown; details?: unknown } | null
  return e?.code === 'PGRST116' && /\b0 rows\b/.test(String(e.details ?? ''))
}

function onQueryOrMutationError(error: unknown): void {
  if (isBenignQueryError(error)) return
  reportError(error, 'query-cache')
}

function onQueryError(error: unknown, query: { meta?: Record<string, unknown> }): void {
  if (query.meta?.mayBeGone && isGone(error)) return
  onQueryOrMutationError(error)
}

/**
 * Single TanStack Query client for the whole app.
 *
 * Defaults chosen per UPGRADE_MASTER_PLAN §4:
 * - staleTime ~30s: data is considered fresh for 30s after fetch, avoiding
 *   redundant refetches on tab-switch/remount while still keeping the app
 *   feeling live (realtime invalidation handles true freshness on top of this).
 * - retry 1: a single retry for transient network blips, no aggressive
 *   exponential backoff storms against Supabase.
 * - refetchOnWindowFocus true: coming back to a stale tab (e.g. reopening
 *   the PWA) triggers a background refresh.
 *
 * queryCache/mutationCache onError (2026-07-10 incident follow-up): a
 * single global hook that reports nearly every data-fetch/mutation failure
 * app-wide via reportError, instead of each failure dying silently in
 * whichever component's console it happened to hit. See
 * BENIGN_QUERY_ERROR_PATTERNS above for the (intentionally short) denylist
 * of expected failures this skips.
 */
export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onQueryError }),
  mutationCache: new MutationCache({ onError: onQueryOrMutationError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: true,
    },
    mutations: {
      retry: 0,
      // Run a save even when the browser thinks it is offline, so it fails at once with a clear message (and the screen keeps what was
      // typed) instead of sitting "paused" with a spinner until the connection returns. Nothing is queued for later.
      networkMode: 'always',
    },
  },
})

// A trip's data, the list of trips and your own row stay for as long as the app is open: with no signal a query dropped after five quiet
// minutes cannot be fetched again, and its tab would open on an error (review 143 item 10). Signing out empties the cache all the same.
for (const head of ['trip', 'trips', 'currentUser']) queryClient.setQueryDefaults([head], { gcTime: Infinity })
