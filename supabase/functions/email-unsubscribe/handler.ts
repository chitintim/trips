// email-unsubscribe: "stop these emails". verify_jwt = false: the signed token in the link is the credential.
//
// The platform serves HTML from the functions domain as plain text, so the pages people see are in the APP
// (/unsubscribe#t=<token>, the link in the email footer) and this function only answers JSON to them.
//   GET, HEAD ?t=   redirects to that page and changes NOTHING (mail scanners and link previews fetch with GET).
//   POST            body {"t": token, "action": "check" | "stop" | "resume"}; "check" changes nothing.
//   POST ?t=        the one-click unsubscribe of RFC 8058 (body "List-Unsubscribe=One-Click"): the address in the
//                   List-Unsubscribe header, which a mail client posts to by itself. Same as "stop".
//   scope 'all'  -> users.email_notifications_enabled
//   scope 'trip' -> trip_participants.reminders_muted for that trip
// Idempotent, so it is not rate limited in the database (it has no cost and no way to hurt anyone but the token's owner).
// Nothing secret is logged: no token, no address.
import { verifyUnsubscribeToken } from '../_shared/unsubscribeToken.ts'
import { corsHeaders } from '../_shared/cors.ts'

export interface UnsubscribeStore {
  tripName(tripId: string): Promise<string | null>
  /** false = the person was not found. */
  setAllEmails(userId: string, enabled: boolean): Promise<boolean>
  setTripMuted(tripId: string, userId: string, muted: boolean): Promise<'ok' | 'not_member' | 'unavailable'>
}

export interface UnsubscribeDeps {
  secret: string | null
  store: UnsubscribeStore
  /** Where the app is (no trailing slash). */
  appBaseUrl: string
}

export type UnsubscribeAction = 'check' | 'stop' | 'resume'
export type UnsubscribeReply =
  | { ok: true; state: 'confirm' | 'stopped' | 'resumed'; scope: 'all' | 'trip'; tripName: string | null }
  | { ok: false; state: 'invalid' | 'unavailable' | 'error' }

const HEADERS: Record<string, string> = {
  ...corsHeaders,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

function json(reply: UnsubscribeReply, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(reply), { status, headers: { ...HEADERS, 'Content-Type': 'application/json', ...extra } })
}

const INVALID = () => json({ ok: false, state: 'invalid' }, 400)
const UNAVAILABLE = () => json({ ok: false, state: 'unavailable' }, 503)

/** The token and action of a POST: a JSON body from the app's page, or a form body (one-click) with the token in the address. Null = not understood. */
async function readPost(req: Request, queryToken: string): Promise<{ token: string; action: UnsubscribeAction } | null> {
  const type = req.headers.get('content-type') ?? ''
  let token: unknown = queryToken
  let action: unknown = null
  try {
    if (type.includes('application/json')) {
      const body = (await req.json()) as { t?: unknown; action?: unknown } | null
      token = body?.t ?? queryToken
      action = body?.action ?? null
    } else if (type.includes('application/x-www-form-urlencoded') || type.includes('text/plain') || type === '') {
      action = new URLSearchParams(await req.text()).get('action')
    } // anything else (multipart/form-data is also allowed by RFC 8058) carries no action
  } catch {
    return null
  }
  if (typeof token !== 'string') return null
  if (action === null) return { token, action: 'stop' } // the RFC 8058 body carries no action
  return action === 'check' || action === 'stop' || action === 'resume' ? { token, action } : null
}

export async function handleUnsubscribe(req: Request, deps: UnsubscribeDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: HEADERS })
  const queryToken = new URL(req.url).searchParams.get('t') ?? ''
  if (req.method === 'GET' || req.method === 'HEAD') {
    // In the fragment, which is never sent to a server.
    const location = `${deps.appBaseUrl}/unsubscribe#t=${encodeURIComponent(queryToken)}`
    return new Response(null, { status: 302, headers: { ...HEADERS, Location: location } })
  }
  if (req.method !== 'POST') return json({ ok: false, state: 'invalid' }, 405, { Allow: 'GET, POST, OPTIONS' })
  if (!deps.secret) return UNAVAILABLE()
  const post = await readPost(req, queryToken)
  if (!post) return INVALID()
  const claims = await verifyUnsubscribeToken(post.token, deps.secret)
  if (!claims) return INVALID()

  if (post.action !== 'check') {
    const wantEmails = post.action === 'resume'
    try {
      if (claims.scope === 'all') {
        if (!(await deps.store.setAllEmails(claims.userId, wantEmails))) return INVALID()
      } else {
        const r = await deps.store.setTripMuted(claims.tripId!, claims.userId, !wantEmails)
        if (r === 'unavailable') return UNAVAILABLE()
        if (r === 'not_member') return INVALID()
      }
    } catch {
      return json({ ok: false, state: 'error' }, 500)
    }
  }
  const tripName = claims.scope === 'trip' ? await deps.store.tripName(claims.tripId!).catch(() => null) : null
  const state = post.action === 'check' ? 'confirm' : post.action === 'resume' ? 'resumed' : 'stopped'
  return json({ ok: true, state, scope: claims.scope, tripName })
}
