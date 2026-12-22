/**
 * A `fetch` that gives up. Without this a request on a bad connection waits for the browser's own limit (minutes), and a save button spins
 * forever. Wrapped around the Supabase client's fetch in src/lib/supabase.ts, so every table read, RPC, auth call, storage upload and edge
 * function call gets a limit:
 *   - 20 s for everything by default;
 *   - 60 s for storage uploads (/storage/v1/object);
 *   - 145 s for receipt scanning (/functions/v1/parse-receipt: the server's own budget for one scan is 135 s);
 *   - 90 s for reading a pasted or shared booking (/functions/v1/ingest: the model alone may take 60 s);
 *   - 150 s for Organise with AI (/functions/v1/reorganize-plan), 60 s for a nudge draft and for the receipt emails (one send per person);
 *   - none for the assistant's streaming reply (/functions/v1/trip-chat): a stream is allowed to run for as long as it keeps talking.
 *
 * What the person sees, in order: after SLOW_AFTER_MS a quiet "Still trying..." (networkStatus.slow), and at the limit the request is aborted
 * with a RequestTimeoutError, which src/lib/errors/friendlyError.ts words as "couldn't confirm it saved, your changes are kept on this screen".
 * Nothing here touches the form: the screen that asked keeps its state and decides what to do with the error.
 *
 * A 401 is handled here too: the access token is renewed once and the very same request is sent again (a 401 means nothing ran, so repeating
 * a write is safe). Only if renewing fails is the session reported as ended (see `onSessionEnded`).
 */
import { networkStatus } from './networkStatus'

export const DEFAULT_TIMEOUT_MS = 20_000
export const UPLOAD_TIMEOUT_MS = 60_000
export const RECEIPT_SCAN_TIMEOUT_MS = 145_000
export const INGEST_TIMEOUT_MS = 90_000
export const REORGANIZE_TIMEOUT_MS = 150_000
export const SLOW_FUNCTION_TIMEOUT_MS = 60_000
export const SLOW_AFTER_MS = 8_000

export class RequestTimeoutError extends Error {
  readonly timeoutMs: number
  constructor(url: string, timeoutMs: number) {
    super(`Request timed out after ${Math.round(timeoutMs / 1000)}s: ${pathOf(url)}`)
    this.name = 'RequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

function pathOf(input: string): string {
  try { return new URL(input, 'http://x.invalid').pathname } catch { return input }
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (typeof URL !== 'undefined' && input instanceof URL) return input.href
  return (input as Request).url
}

/** How long a request to this URL may take; null means no limit. */
export function timeoutForUrl(url: string): number | null {
  const path = pathOf(url)
  if (path.startsWith('/functions/v1/trip-chat')) return null
  if (path.startsWith('/functions/v1/parse-receipt')) return RECEIPT_SCAN_TIMEOUT_MS
  if (path.startsWith('/functions/v1/ingest')) return INGEST_TIMEOUT_MS
  if (path.startsWith('/functions/v1/reorganize-plan')) return REORGANIZE_TIMEOUT_MS
  if (path.startsWith('/functions/v1/nudge-draft') || path.startsWith('/functions/v1/receipt-notice')) return SLOW_FUNCTION_TIMEOUT_MS
  if (path.startsWith('/storage/v1/object')) return UPLOAD_TIMEOUT_MS
  return DEFAULT_TIMEOUT_MS
}

export interface TimeoutFetchOptions {
  baseFetch?: typeof fetch
  /** Renews the access token; resolves the new one, or null when it could not. Called at most once per request. */
  refreshToken?: () => Promise<string | null>
  /** Called when renewing failed after a 401. */
  onSessionEnded?: () => void
  /** Called when the auth server refuses a refresh-token exchange (the sign-in cannot be renewed in the background either). */
  onRefreshRejected?: () => void
  slowAfterMs?: number
}

function isAuthRefreshUrl(url: string): boolean {
  return pathOf(url).startsWith('/auth/v1/')
}

export function createTimeoutFetch(opts: TimeoutFetchOptions = {}): typeof fetch {
  const baseFetch = opts.baseFetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const slowAfter = opts.slowAfterMs ?? SLOW_AFTER_MS

  async function once(input: RequestInfo | URL, init: RequestInit | undefined, url: string): Promise<Response> {
    const limit = timeoutForUrl(url)
    if (limit === null) return baseFetch(input, init)

    const ctrl = new AbortController()
    const outer = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined)
    let timedOut = false
    let onOuterAbort: (() => void) | null = null
    if (outer) {
      if (outer.aborted) ctrl.abort(outer.reason)
      else {
        onOuterAbort = () => ctrl.abort(outer.reason)
        outer.addEventListener('abort', onOuterAbort, { once: true })
      }
    }
    let slowCounted = false
    const slowTimer = setTimeout(() => { slowCounted = true; networkStatus.slowStarted() }, slowAfter)
    const limitTimer = setTimeout(() => { timedOut = true; ctrl.abort() }, limit)
    try {
      return await baseFetch(input, { ...init, signal: ctrl.signal })
    } catch (err) {
      if (timedOut) throw new RequestTimeoutError(url, limit)
      throw err
    } finally {
      clearTimeout(slowTimer)
      clearTimeout(limitTimer)
      if (slowCounted) networkStatus.slowEnded()
      if (outer && onOuterAbort) outer.removeEventListener('abort', onOuterAbort)
    }
  }

  return async function timeoutFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = urlOf(input)
    const res = await once(input, init, url)
    if (opts.onRefreshRejected && !res.ok && res.status < 500 && res.status !== 429 && res.status !== 408 && /[?&]grant_type=refresh_token/.test(url)) opts.onRefreshRejected()
    if (res.status !== 401 || !opts.refreshToken || isAuthRefreshUrl(url)) return res
    // Only a request that carries our own bearer token can be repeated with a new one. A body that is a stream cannot be replayed.
    const headers = new Headers(init?.headers ?? (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined))
    const auth = headers.get('Authorization')
    if (!auth || !/^Bearer /i.test(auth) || (init?.body && typeof ReadableStream !== 'undefined' && init.body instanceof ReadableStream)) return res
    // The anon key alone (signed out) is not a session to renew.
    const fresh = await opts.refreshToken().catch(() => null)
    if (!fresh) {
      opts.onSessionEnded?.()
      return res
    }
    if (`Bearer ${fresh}` === auth) return res
    headers.set('Authorization', `Bearer ${fresh}`)
    return once(input, { ...init, headers }, url)
  }
}
