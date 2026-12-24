// email-unsubscribe: "stop these emails". verify_jwt = false: the signed token in the link is the credential.
//
// The platform serves HTML from the functions domain as plain text, so the pages people see are in the APP
// (/unsubscribe#t=<token>, the link in the email footer) and this function only answers JSON to them.
//   GET, HEAD ?t=   redirects to that page and changes NOTHING (mail scanners and link previews fetch with GET).
//   POST            body {"t": token, "action": "check" | "stop" | "resume"}; "check" changes nothing.
//   POST ?t=        the one-click unsubscribe of RFC 8058 (body "List-Unsubscribe=One-Click"): the address in the
//                   List-Unsubscribe header, which a mail client posts to by itself. Same as "stop".
//   scope 'all'      -> both switches: the link in an email sent before there were two said "stop all emails" (security review 117, M3)
//   scope 'all', reminders only (the link in a reminder email sent now) -> users.email_notifications_enabled alone
//   scope 'trip'     -> trip_participants.reminders_muted for that trip
//   scope 'personal' -> users.personal_emails_enabled (money and place)
// A link changes only its own switch. Following one (GET, or a mail program's POST) can only stop; turning back on is the page's button.
// Every answer says what still comes (`stillComes`), so the page can, and `split`: whether money and place emails have their own switch yet.
// Idempotent, so it is not rate limited in the database (it has no cost and no way to hurt anyone but the token's owner).
// Nothing secret is logged: no token, no address.
import { verifyUnsubscribeToken } from '../_shared/unsubscribeToken.ts'
import { corsHeaders } from '../_shared/cors.ts'

export interface UnsubscribeStore {
  tripName(tripId: string): Promise<string | null>
  /** Both switches (the database sets the second one with the first). false = the person was not found. */
  setAllEmails(userId: string, enabled: boolean): Promise<boolean>
  /** The reminder switch alone (the only one before there are two). false = the person was not found. */
  setReminderEmails(userId: string, enabled: boolean): Promise<boolean>
  setTripMuted(tripId: string, userId: string, muted: boolean): Promise<'ok' | 'not_member' | 'unavailable'>
  /** 'unavailable' = the column is not there yet. */
  setPersonalEmails(userId: string, enabled: boolean): Promise<'ok' | 'not_found' | 'unavailable'>
  /** The person's switches as they are now. `personal` is null while there is only one switch. */
  choices(userId: string): Promise<{ reminders: boolean; personal: boolean | null } | null>
}

export interface UnsubscribeDeps {
  secret: string | null
  store: UnsubscribeStore
  /** Where the app is (no trailing slash). */
  appBaseUrl: string
}

export type UnsubscribeAction = 'check' | 'stop' | 'resume'
export type UnsubscribeReply =
  | { ok: true; state: 'confirm' | 'stopped' | 'resumed'; scope: 'all' | 'trip' | 'personal'; tripName: string | null; stillComes: string; split: boolean }
  | { ok: false; state: 'invalid' | 'unavailable' | 'error' }

const SIGN_IN = 'Sign-in emails always come.'
const PERSONAL_STILL = 'Emails still come when somebody says they sent you money, when there is a receipt to fill in and when a place is offered to you.'

/** What keeps arriving after this link's switch is off, in the page's words. */
export function stillComes(scope: 'all' | 'trip' | 'personal', now: { reminders: boolean; personal: boolean | null } | null, everything = false): string {
  if (scope === 'all' && everything) return SIGN_IN
  if (scope === 'trip') {
    return now?.personal === false ? `Reminders for your other trips still come. ${SIGN_IN}` : `${PERSONAL_STILL} Reminders for your other trips still come. ${SIGN_IN}`
  }
  if (scope === 'personal') return now?.reminders === false ? SIGN_IN : `Reminder emails still come, one a day at most. ${SIGN_IN}`
  // only one switch yet (null), or the person has turned the other one off too
  return now?.personal === true ? `${PERSONAL_STILL} ${SIGN_IN}` : SIGN_IN
}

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
      // A form is what a mail program posts. It can ask ("check") or stop; it can never turn anything back on.
      action = new URLSearchParams(await req.text()).get('action')
      if (action === 'resume') action = 'stop'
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
        const set = claims.remindersOnly ? deps.store.setReminderEmails : deps.store.setAllEmails
        if (!(await set.call(deps.store, claims.userId, wantEmails))) return INVALID()
      } else if (claims.scope === 'personal') {
        const r = await deps.store.setPersonalEmails(claims.userId, wantEmails)
        if (r === 'unavailable') return UNAVAILABLE()
        if (r === 'not_found') return INVALID()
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
  const now = await deps.store.choices(claims.userId).catch(() => null)
  return json({ ok: true, state, scope: claims.scope, tripName, stillComes: stillComes(claims.scope, now, !claims.remindersOnly), split: now !== null && now.personal !== null })
}
