/**
 * The app's own web address and the in-app links functions put in messages. ONE place, so a message can never point at an old host
 * (nudge-draft used to default to chitintim.github.io/trips, which no longer serves the app).
 *
 * Deep links are `<base>/<tripId>?open=<target>`; the targets are the ones the app routes (src/pages/tripDeepLinks.ts):
 * rsvp, todos, settle, question:<id>, claim:<expenseId>, payment:<settlementId>, book:<id>.
 */

export const DEFAULT_APP_BASE_URL = 'https://trips.fontem.ai'

function envBaseUrl(): string | undefined {
  try { return Deno.env.get('APP_BASE_URL') } catch { return undefined } // no env permission (unit tests): default
}

/** A usable base address: absolute http(s), no trailing slash; anything else (unset, junk, a javascript: URL) gives the default. */
export function appBaseUrl(raw: string | null | undefined = envBaseUrl()): string {
  const v = (raw ?? '').trim()
  if (!v) return DEFAULT_APP_BASE_URL
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return DEFAULT_APP_BASE_URL
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return DEFAULT_APP_BASE_URL
  }
}

export type NudgeBlockerType =
  | 'pending_rsvp'
  | 'unvoted_poll'
  | 'unclaimed_items'
  | 'unpaid_settlement'
  | 'unbooked_won_poll'
  | 'expiring_cancellation_window'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The `?open=` value for a blocker (no leading `?open=`). Falls back to the person's to-dos when the blocker has no single screen. */
export function openParamForBlocker(type: NudgeBlockerType, entityId?: string | null): string {
  const id = entityId && UUID_RE.test(entityId) ? entityId.toLowerCase() : null
  switch (type) {
    case 'pending_rsvp': return 'rsvp'
    case 'unvoted_poll': return id ? `question:${id}` : 'todos'
    case 'unclaimed_items': return id ? `claim:${id}` : 'todos'
    case 'unpaid_settlement': return id ? `payment:${id}` : 'settle'
    // The entity here is the question's id, but the app's `book:` link wants an OPTION id, so it would open nothing: the to-dos list is the honest target.
    case 'unbooked_won_poll': return 'todos'
    case 'expiring_cancellation_window': return 'todos'
  }
}

/** `<base>/<tripId>?open=<target>`. tripId must be a UUID (the caller has already validated it). */
export function nudgeDeepLink(base: string, tripId: string, type: NudgeBlockerType, entityId?: string | null): string {
  return `${base.replace(/\/+$/, '')}/${tripId}?open=${openParamForBlocker(type, entityId)}`
}

// Anything that looks like an address: http(s)://..., www.something, or host.tld/path.
const ADDRESS_LIKE = /(?:https?:\/\/|www\.)[^\s<>"')\]]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|app|co|uk|me|ly|gl|link|xyz|info|biz|site|online|dev|page)\/[^\s<>"')\]]*/gi

/**
 * Makes a drafted message safe to copy into WhatsApp: every address in it other than `deepLink` is removed (a model that was talked into
 * adding a phishing link loses it), and `deepLink` is appended when the message does not already contain it.
 */
export function sanitizeNudgeMessage(message: string, deepLink: string): string {
  const parts = message.split(deepLink).map((p) => p.replace(ADDRESS_LIKE, '').replace(/[ \t]{2,}/g, ' '))
  let out = parts.join(deepLink).trim()
  if (!out.includes(deepLink)) out = `${out}${out ? ' ' : ''}${deepLink}`
  return out
}
