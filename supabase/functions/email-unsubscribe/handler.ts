// email-unsubscribe: the PUBLIC "stop these emails" page. verify_jwt = false: the signed token in the link is the credential.
//   GET  ?t=  shows a confirm page and changes NOTHING (mail scanners and link previews fetch with GET).
//   POST ?t=  action 'stop' (the default; also the one-click body "List-Unsubscribe=One-Click" a mail client sends) or 'resume' (undo).
//             scope 'all'  -> users.email_notifications_enabled
//             scope 'trip' -> trip_participants.reminders_muted for that trip
// Idempotent, so it is not rate limited in the database (it has no cost and no way to hurt anyone but the token's owner).
// Nothing secret is logged: no token, no address.
import { verifyUnsubscribeToken, type UnsubscribeClaims } from '../_shared/unsubscribeToken.ts'
import { confirmPage, donePage, messagePage, resumedPage, type Scope } from './page.ts'

export interface UnsubscribeStore {
  tripName(tripId: string): Promise<string | null>
  /** false = the person was not found. */
  setAllEmails(userId: string, enabled: boolean): Promise<boolean>
  setTripMuted(tripId: string, userId: string, muted: boolean): Promise<'ok' | 'not_member' | 'unavailable'>
}

export interface UnsubscribeDeps {
  secret: string | null
  store: UnsubscribeStore
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
}

function page(html: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, ...extra } })
}

const INVALID = () => page(messagePage('This link is not valid', 'It may have been copied incompletely. You can turn reminder emails off in your profile in the app instead.'), 400)
const UNAVAILABLE = () => page(messagePage('Not available yet', 'This page is not switched on yet. Please turn reminder emails off in your profile in the app instead.'), 503)
const BUSY = () => page(messagePage('Something went wrong', 'We could not save that. Please try again in a moment, or use your profile in the app.'), 500)

async function readAction(req: Request): Promise<'stop' | 'resume' | null> {
  const type = req.headers.get('content-type') ?? ''
  let params: URLSearchParams
  try {
    params = type.includes('application/x-www-form-urlencoded') || type.includes('text/plain') || type === ''
      ? new URLSearchParams(await req.text())
      : new URLSearchParams()
  } catch {
    return null
  }
  const a = params.get('action')
  if (a === 'resume') return 'resume'
  if (a === null || a === 'stop') return 'stop' // the RFC 8058 body carries no action
  return null
}

async function scopeFor(claims: UnsubscribeClaims, store: UnsubscribeStore): Promise<Scope> {
  return claims.scope === 'all' ? { scope: 'all' } : { scope: 'trip', tripName: await store.tripName(claims.tripId!).catch(() => null) }
}

export async function handleUnsubscribe(req: Request, deps: UnsubscribeDeps): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'HEAD') {
    return page(messagePage('Not allowed', 'This page only opens from the link in an email.'), 405, { Allow: 'GET, POST' })
  }
  if (!deps.secret) return UNAVAILABLE()
  const url = new URL(req.url)
  const token = url.searchParams.get('t') ?? ''
  const claims = await verifyUnsubscribeToken(token, deps.secret)
  if (!claims) return INVALID()
  const postUrl = `${url.pathname}?t=${encodeURIComponent(token)}`

  if (req.method !== 'POST') {
    return page(confirmPage(await scopeFor(claims, deps.store), postUrl))
  }

  const action = await readAction(req)
  if (!action) return INVALID()
  const wantEmails = action === 'resume'
  try {
    if (claims.scope === 'all') {
      if (!(await deps.store.setAllEmails(claims.userId, wantEmails))) return INVALID()
    } else {
      const r = await deps.store.setTripMuted(claims.tripId!, claims.userId, !wantEmails)
      if (r === 'unavailable') return UNAVAILABLE()
      if (r === 'not_member') return INVALID()
    }
  } catch {
    return BUSY()
  }
  const scope = await scopeFor(claims, deps.store)
  return page(action === 'resume' ? resumedPage(scope) : donePage(scope, postUrl))
}
