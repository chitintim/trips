// trip-calendar: the calendar-subscribe feed. PUBLIC (verify_jwt = false): calendar apps fetch it in the background and cannot sign in, so the long random secret in the
// PATH is the whole credential. It gives read-only calendar data for one person. Only its SHA-256 is stored; a wrong, old or switched-off link gets the same bare 404.
// NOTHING about the request is logged here (no address, no secret).
import { buildFeed, type FeedData } from '../_shared/calendar/feed.ts'
import { sha256Hex } from '../_shared/paymentToken.ts'

const TOKEN_RE = /^[0-9a-f]{64}$/

export interface CalendarDeps {
  /** null = unknown, switched off, or no longer on the trip. Throws when the database cannot be read. */
  load(tokenHash: string): Promise<FeedData | null>
  appBaseUrl: string
  now?: () => number
  limiter?: Limiter
}

export interface Limiter {
  /** true when this key has had more than `limit` hits in the current window (the hit is counted). */
  hit(key: string, limit: number, now: number): boolean
}

const WINDOW_MS = 60_000
/** Reads of one link per minute. Calendar apps ask every few minutes at most. */
export const PER_LINK = 20
/** Wrong or unusable links per minute from one address. */
export const PER_ADDRESS_MISSES = 30

/** Counts in this function instance only: a brake on hammering, not a security control (the secret is far too long to guess). */
export function memoryLimiter(maxKeys = 5000): Limiter {
  const seen = new Map<string, { start: number; n: number }>()
  return {
    hit(key, limit, now) {
      let e = seen.get(key)
      if (!e || now - e.start >= WINDOW_MS) {
        if (seen.size >= maxKeys) seen.clear()
        e = { start: now, n: 0 }
        seen.set(key, e)
      }
      e.n += 1
      return e.n > limit
    },
  }
}

const shared = memoryLimiter()

const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }
const plain = (status: number, text: string, extra: Record<string, string> = {}) =>
  new Response(text, { status, headers: { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra } })

/** The secret is the last part of the path, with or without ".ics". */
export function tokenFromUrl(url: string): string | null {
  const last = new URL(url).pathname.split('/').pop() ?? ''
  const token = last.replace(/\.ics$/, '')
  return TOKEN_RE.test(token) ? token : null
}

const matches = (header: string | null, etag: string) => !!header && header.split(',').map((v) => v.trim().replace(/^W\//, '')).some((v) => v === etag || v === '*')

export async function handleCalendar(req: Request, deps: CalendarDeps): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'Method not allowed', { Allow: 'GET, HEAD' })
  const limiter = deps.limiter ?? shared
  const now = (deps.now ?? Date.now)()
  const address = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  const slow = () => plain(429, 'Too many requests', { 'Retry-After': '60' })
  const miss = () => (limiter.hit(`miss:${address}`, PER_ADDRESS_MISSES, now) ? slow() : plain(404, 'Not found'))

  const token = tokenFromUrl(req.url)
  if (!token) return miss()
  const hash = await sha256Hex(token)
  if (limiter.hit(`link:${hash}`, PER_LINK, now)) return slow()

  let body: string
  try {
    const data = await deps.load(hash)
    if (!data) return miss()
    body = buildFeed(data, deps.appBaseUrl)
  } catch {
    console.error('[trip-calendar] could not build a feed')
    return plain(503, 'Temporarily unavailable', { 'Retry-After': '600' })
  }

  const etag = `"${await sha256Hex(body)}"`
  const headers = { ...BASE_HEADERS, ETag: etag, 'Cache-Control': 'private, max-age=300' }
  if (matches(req.headers.get('if-none-match'), etag)) return new Response(null, { status: 304, headers })
  return new Response(req.method === 'HEAD' ? null : body, {
    status: 200,
    headers: { ...headers, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="trips.ics"' },
  })
}
