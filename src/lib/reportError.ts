import { supabase } from './supabase'
import { APP_BUILD } from './appVersion'

/**
 * Fire-and-forget client-side error telemetry (2026-07-10 incident
 * follow-up): every production bug that night failed SILENTLY -- errors
 * died in users' browser consoles with zero visibility. reportError() is
 * the one interface every choke point (ErrorBoundary, the vite
 * preload-error listener, React Query's global caches, callRpc.ts) reports
 * through, feeding public.client_errors via the log_client_error RPC (see
 * supabase/migrations/20260711120000_client_errors.sql).
 *
 * No third-party account (e.g. Sentry) is available today, so this writes
 * to the app's own Supabase project -- but the narrow signature here
 * (`reportError(error, context)`, no return value, never throws) is
 * intentionally shaped so a real APM transport could be swapped in behind
 * it later without touching any call site.
 *
 * Contract callers can rely on:
 *   - NEVER throws. An error reporter that itself fails is worse than no
 *     error reporter -- every failure path falls back to console.debug.
 *   - Fire-and-forget: does not await the network request, so it never
 *     slows down or blocks the caller.
 *   - Deduped: the same message+context reported repeatedly inside a 30s
 *     window is only sent once, so a render-loop error can't generate
 *     thousands of rows.
 *   - Capped: at most MAX_REPORTS_PER_SESSION reports are ever sent for
 *     the lifetime of this tab, as a belt-and-braces flood guard on top of
 *     dedupe.
 *   - A request that leaving the page cut off (a reload, a link away) is not
 *     a fault: a failure to reach the server is held for a moment and dropped
 *     if the page is being left, so no row is written and no log request is
 *     started that the browser would cut off in turn.
 *   - Disabled in dev (`import.meta.env.DEV`): logs to console.error
 *     instead of hitting the network, so local development never writes
 *     rows into the shared table.
 */

// Same message+context reported again inside this window is dropped after
// the first report.
const DEDUPE_WINDOW_MS = 30_000

// Absolute ceiling on reports per session/tab, regardless of how many
// distinct message+context pairs show up.
const MAX_REPORTS_PER_SESSION = 20

const recentlyReported = new Map<string, number>()
let reportCount = 0

/** What the browsers say when a request got no answer at all: Safari, Chrome, Firefox. */
const NO_ANSWER = /load failed|failed to fetch|networkerror when attempting/i
/** The same for a part of the app that did not arrive. */
const NO_CHUNK = /importing a module script failed|dynamically imported module|unable to preload/i
/** Long enough for the page to say it is being left: a browser fails the requests in flight as it starts to leave. */
const NO_ANSWER_HOLD_MS = 1_000
/** A leaving that did not happen (the person chose to stay) is forgotten after this long. */
const STAYED_MS = 10_000

let leftAt: number | null = null
const beingLeft = (): boolean => leftAt !== null && Date.now() - leftAt < STAYED_MS
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Safari on a phone has no `beforeunload`; `pagehide` is the one every browser sends.
  const leaving = () => {
    leftAt = Date.now()
  }
  window.addEventListener('beforeunload', leaving)
  window.addEventListener('pagehide', leaving)
  window.addEventListener('pageshow', () => {
    leftAt = null
  })
}

/** Test-only: resets module-level dedupe/cap state between test cases. */
export function __resetReportErrorStateForTests(): void {
  recentlyReported.clear()
  reportCount = 0
  leftAt = null
}

function normalize(error: unknown): { message: string; stack: string | undefined } {
  if (error instanceof Error) {
    return { message: error.message || String(error), stack: error.stack }
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message)
    const stack = 'stack' in error ? (error as { stack?: unknown }).stack : undefined
    return { message, stack: stack === undefined ? undefined : String(stack) }
  }
  return { message: String(error), stack: undefined }
}

/** The SPA route only -- strips everything after '?' so tokens/codes in a query string are never captured. */
function currentPath(): string {
  try {
    return window.location.pathname
  } catch {
    return ''
  }
}

function currentUserAgent(): string | null {
  return typeof navigator === 'undefined' ? null : navigator.userAgent
}

/**
 * Decides whether this message+context should be reported right now given
 * dedupe window + session cap, and records the attempt if so. Pure and
 * side-effecting only on the module-level Maps/counters above -- kept as
 * its own function so the policy is unit-testable without touching
 * supabase or import.meta.env.
 */
function shouldReport(dedupeKey: string, now: number): boolean {
  const lastReported = recentlyReported.get(dedupeKey)
  if (lastReported !== undefined && now - lastReported < DEDUPE_WINDOW_MS) return false

  if (reportCount >= MAX_REPORTS_PER_SESSION) return false

  recentlyReported.set(dedupeKey, now)
  reportCount++
  return true
}

export function reportError(error: unknown, context: string): void {
  const { message, stack } = normalize(error)

  if (import.meta.env.DEV) {
    // Kill switch for local dev: stay in the console, never touch the
    // network or write into the shared telemetry table.
    console.error(`[reportError:${context}]`, error)
    return
  }

  // Not held: a part that is missing after a deploy is followed by a reload of the app's own, which must not swallow its report. It is dropped
  // only where the person's leaving had already begun.
  if (NO_CHUNK.test(message) && beingLeft()) return
  if (NO_CHUNK.test(message) || !NO_ANSWER.test(message)) return send(message, stack, context)
  const path = currentPath()
  setTimeout(() => {
    if (beingLeft()) console.debug(`reportError: ${context} was cut off by leaving the page`)
    else send(message, stack, context, path)
  }, NO_ANSWER_HOLD_MS)
}

function send(message: string, stack: string | undefined, context: string, path = currentPath()): void {
  const dedupeKey = `${context}::${message}`
  if (!shouldReport(dedupeKey, Date.now())) return

  // supabase.rpc() called directly as a method call (never detached into an
  // intermediate variable) -- see src/lib/callRpc.ts for why that matters.
  // This call is deliberately NOT routed through callRpc: callRpc reports
  // its own failures via reportError, and this path must never be able to
  // recurse back into itself. Wrapped in an async IIFE (rather than
  // .then()/.catch()) so both a synchronous throw and a rejected promise
  // land in the same try/catch -- and since async functions never throw
  // synchronously to their caller (any error becomes part of the returned,
  // here-ignored, promise), reportError itself can never throw.
  void (async () => {
    try {
      const { error: rpcError } = await supabase.rpc('log_client_error' as never, {
        p_message: message,
        p_stack: stack ?? null,
        p_context: context,
        p_url: path,
        p_user_agent: currentUserAgent(),
        p_app_version: APP_BUILD,
      } as never)
      if (rpcError) console.debug('reportError: log_client_error failed', rpcError)
    } catch (err) {
      console.debug('reportError: log_client_error threw', err)
    }
  })()
}
