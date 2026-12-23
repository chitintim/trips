/**
 * What may be kept on the device, by query key (an allow-list: everything else is left out) and by field (a deep walk drops secrets from
 * whatever is kept). Never kept: anybody's bank or payment details, the assistant's chats, the email log, invitation links and codes,
 * calendar links, admin data, signed file links, tokens. Other people's expenses ARE kept: what you owe is computed from the whole ledger.
 */
import type { QueryKey } from '@tanstack/react-query'

/** `['trip', id, X]` kept when X is one of these (and nothing follows, except where said). */
const TRIP_DOMAINS = new Set([
  'detail', 'participants', 'sections', 'options', 'votes', 'questionPasses', 'selections', 'actions', 'checklists', 'expenses',
  'settlements', 'settlementCarryovers', 'timeline', 'bookings', 'places', 'notes', 'essentials',
])
/** The first page of the activity feed, at most. */
const ACTIVITY_LIMIT = 100

/** Whose record a query belongs in: a trip's, the list's (''), or both (the person's own row). Null: never kept. */
export function keptScope(key: QueryKey, userId: string): { tripId: string } | 'every' | null {
  const [head, a, b, c] = key as readonly unknown[]
  if (head === 'trips') return key.length === 1 ? { tripId: '' } : null
  if (head === 'currentUser') return key.length === 2 && a === userId ? 'every' : null
  if (head !== 'trip' || typeof a !== 'string' || !a || typeof b !== 'string') return null
  const kept =
    (key.length === 3 && TRIP_DOMAINS.has(b)) ||
    (key.length === 4 && b === 'participants' && c === 'all') ||
    (key.length === 4 && b === 'expenses' && c === 'claimResponses') ||
    (key.length === 4 && b === 'activityFeed' && typeof c === 'number' && c <= ACTIVITY_LIMIT)
  return kept ? { tripId: a } : null
}

/** Field names whose values are never written, at any depth. */
const SECRET_KEY =
  /(^|_)(code|token|secret)s?$|token|payment_?details|pay(ment)?_?(handle|link|id|info)|revolut|monzo|paypal|^iban$|sort_?code|account_?(number|name|holder)|bank_?(name|details|account)|invit(e|ation)_?(code|link|url)|calendar_?(link|url|feed)|(feed|ics|webcal|signed)_?url/i

/** Links that carry their own credential, wherever they are written (a field, or inside a sentence somebody typed). */
const SECRET_LINK =
  /(?:webcal:|https?:\/\/|\/)[^\s"'<>()]*?(?:\/storage\/v1\/object\/sign\/|[?&](?:token|access_token|signature|code|invite)=|\/functions\/v1\/calendar|\/(?:join|claim)\/[\w-]{4,})[^\s"'<>()]*/gi
const JWT = /eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g
export const LEFT_OUT = '(link not saved)'

/** A copy of `value` with every secret field dropped and every credential-bearing link or token replaced. */
export function scrub<T>(value: T): T {
  if (typeof value === 'string') return value.replace(SECRET_LINK, LEFT_OUT).replace(JWT, LEFT_OUT) as T
  if (Array.isArray(value)) return value.map((v) => scrub(v)) as T
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) if (!SECRET_KEY.test(k)) out[k] = scrub(v)
  return out as T
}
