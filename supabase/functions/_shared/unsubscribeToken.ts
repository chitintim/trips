/**
 * Signed links for "stop these emails". A token is `base64url(JSON payload) + '.' + base64url(HMAC-SHA256(secret, payloadB64))`.
 * It names one person and one scope: every email ('all'; with `remindersOnly`, the reminder emails), one trip's ('trip'), or the emails about
 * their money and their place ('personal'). A link only ever names what it stops; no scope is ever widened or reused for another. It does not expire: an unsubscribe link
 * in an old email must keep working. The secret is the function secret UNSUBSCRIBE_SECRET; without it no link is made and the
 * callers leave the header and the footer links out.
 */

export interface UnsubscribeClaims {
  userId: string
  scope: 'all' | 'trip' | 'personal'
  tripId?: string
  /** Scope 'all' only: this link came with a reminder email and stops the reminders. Without it (every link sent before the second switch) 'all' stops everything. */
  remindersOnly?: boolean
  /** Epoch seconds. */
  issuedAt: number
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MIN_SECRET_LENGTH = 16
const enc = new TextEncoder()

function b64urlEncode(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4))
    return Uint8Array.from(bin, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  const n = Math.max(a.length, b.length)
  for (let i = 0; i < n; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

export async function signUnsubscribeToken(claims: UnsubscribeClaims, secret: string): Promise<string> {
  if (secret.length < MIN_SECRET_LENGTH) throw new Error('The unsubscribe secret is too short')
  const payload: Record<string, unknown> = { u: claims.userId, s: claims.scope, i: claims.issuedAt }
  if (claims.scope === 'trip') payload.t = claims.tripId
  if (claims.scope === 'all' && claims.remindersOnly) payload.r = 1
  const body = b64urlEncode(enc.encode(JSON.stringify(payload)))
  return `${body}.${b64urlEncode(await hmac(secret, body))}`
}

/** The claims, or null on ANY problem (shape, signature, ids, scope). */
export async function verifyUnsubscribeToken(token: string, secret: string): Promise<UnsubscribeClaims | null> {
  try {
    if (typeof token !== 'string' || token.length > 600 || secret.length < MIN_SECRET_LENGTH) return null
    const parts = token.split('.')
    if (parts.length !== 2) return null
    const sig = b64urlDecode(parts[1])
    if (!sig || !sameBytes(sig, await hmac(secret, parts[0]))) return null
    const raw = b64urlDecode(parts[0])
    if (!raw) return null
    const p = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>
    if (typeof p.u !== 'string' || !UUID_RE.test(p.u)) return null
    if (typeof p.i !== 'number' || !Number.isFinite(p.i)) return null
    if (p.s === 'all' || p.s === 'personal') {
      if (p.t !== undefined) return null
      return { userId: p.u.toLowerCase(), scope: p.s, issuedAt: p.i, ...(p.s === 'all' && p.r === 1 ? { remindersOnly: true } : {}) }
    }
    if (p.s === 'trip') {
      if (typeof p.t !== 'string' || !UUID_RE.test(p.t)) return null
      return { userId: p.u.toLowerCase(), scope: 'trip', tripId: p.t.toLowerCase(), issuedAt: p.i }
    }
    return null
  } catch {
    return null
  }
}

function env(name: string): string | undefined {
  try { return Deno.env.get(name) } catch { return undefined } // no env permission (unit tests)
}

/** The configured secret, or null when unset or too short (the feature is then simply off). */
export function unsubscribeSecret(): string | null {
  const v = (env('UNSUBSCRIBE_SECRET') ?? '').trim()
  return v.length >= MIN_SECRET_LENGTH ? v : null
}

/**
 * `<SUPABASE_URL>/functions/v1`, from what the edge runtime provides (SUPABASE_URL is set by Supabase in every function), or null.
 * There is no other setting for it: a caller that wants the default leaves `functionsBaseUrl` out or passes this.
 */
export function functionsBaseUrl(): string | null {
  const supa = (env('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '')
  return /^https?:\/\/[^\s<>]+$/.test(supa) ? `${supa}/functions/v1` : null
}

/**
 * `<functions base>/email-unsubscribe?t=<token>`, or null when the secret or the base address is missing. This is the
 * one-click address for the List-Unsubscribe HEADER only; people are sent to unsubscribePageUrl. The token is the same
 * every time for the same person and scope (no time in it unless `now` is given), so a retried email has the same body.
 */
export async function unsubscribeUrlFor(args: {
  userId: string
  tripId?: string
  /** 'personal' for the emails about money and place; 'everything' to stop all emails; left out: the reminder emails ('all' marked reminders only), or one trip's when a tripId is given. */
  scope?: 'personal' | 'everything'
  secret?: string | null
  functionsBaseUrl?: string | null
  now?: Date
}): Promise<string | null> {
  const secret = args.secret === undefined ? unsubscribeSecret() : args.secret
  if (!secret || secret.length < MIN_SECRET_LENGTH) return null
  const base = args.functionsBaseUrl === undefined ? functionsBaseUrl() : args.functionsBaseUrl
  if (!base) return null
  const issuedAt = args.now ? Math.floor(args.now.getTime() / 1000) : 0
  const token = await signUnsubscribeToken(
    args.tripId ? { userId: args.userId, scope: 'trip', tripId: args.tripId, issuedAt } : args.scope === 'personal' ? { userId: args.userId, scope: 'personal', issuedAt }
      : { userId: args.userId, scope: 'all', issuedAt, ...(args.scope === 'everything' ? {} : { remindersOnly: true }) },
    secret,
  )
  return `${base.replace(/\/+$/, '')}/email-unsubscribe?t=${token}`
}

/**
 * The link for the email's footer: the app's own page, with the token in the fragment (never sent to a server). The
 * functions domain serves HTML as plain text, so the page cannot live in the function.
 */
export function unsubscribePageUrl(oneClickUrl: string | null, appBaseUrl: string): string | null {
  const token = oneClickUrl?.split('?t=')[1]
  return token ? `${appBaseUrl.replace(/\/+$/, '')}/unsubscribe#t=${token}` : null
}
