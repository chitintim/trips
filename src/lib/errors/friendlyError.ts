/**
 * The ONE place that turns whatever was thrown (a Supabase/PostgREST error, a fetch failure, an edge function's `{ success:false, error, code }`
 * body, a plain string, a JS error) into words a person can act on: one plain sentence, then what to do next.
 *
 * Toasts, inline error text and the error boundary all go through here. The raw detail never reaches the screen; it is returned as `technical`
 * for the logged report (src/lib/reportError.ts already records the raw error).
 *
 * Shapes this understands (all of them occur in the app today):
 *   - fetch failures:  TypeError "Failed to fetch" (Chrome), "Load failed" (Safari), "NetworkError when attempting to fetch resource" (Firefox)
 *   - our timeouts:    RequestTimeoutError (src/lib/errors/fetchTimeout.ts), browser AbortError / TimeoutError
 *   - PostgREST:       { message, details, hint, code } with code 42501 (RLS), 23505, 23503, PGRST116, PGRST301 (JWT expired), P0001 + hint
 *   - GoTrue:          AuthApiError / AuthSessionMissingError { name, status, code }
 *   - Edge functions:  FunctionsHttpError / FunctionsFetchError / FunctionsRelayError, or a body { success:false, error, message, code }
 */
import { refusalMessage } from '../writeRefusals'
import { hasUnfinishedWork } from '../unfinishedWork'

export type ErrorKind =
  | 'offline'
  | 'timeout'
  | 'session'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'refused'
  | 'rate_limited'
  | 'busy'
  | 'server'
  | 'invalid'
  | 'unknown'

export interface FriendlyError {
  kind: ErrorKind
  /** One plain sentence saying what happened. */
  title: string
  /** What to do next. */
  next: string
  /** title + next as one string, for a toast description or an inline error. */
  message: string
  /** True when trying the same thing again may well work (offline, timeout, server trouble). */
  retryable: boolean
  /** The raw detail, for the logged report only. Never show this. */
  technical: string
}

/** The pieces of an error we look at, whatever its class. */
interface Parts {
  message: string
  code: string
  hint: string
  status: number | null
  name: string
}

export const FALLBACK_MESSAGE = "Couldn't do that. Try again, and if it keeps happening, reload the page."
/** Where something typed is on screen: a reload would throw it away, so nothing says to reload. */
export const KEPT_ON_SCREEN = 'Try again. What you typed is still here.'

// Anchored: a plain sentence of ours that merely contains "failed to fetch" (say, "Failed to fetch the exchange rate") is not a dropped connection.
const OFFLINE_RE = /^\s*(typeerror:\s*)?(failed to fetch|load failed|networkerror when attempting to fetch resource\.?|network request failed|network error|fetch failed|failed to send a request to the edge function|err_internet_disconnected|err_network_changed)\s*$/i // copy-ok: matches raw error text
const TIMEOUT_RE = /timed out|timeout|the operation was aborted|signal is aborted|aborterror|request took too long/i
const JWT_RE = /jwt expired|invalid jwt|jwt (is )?(malformed|invalid)|invalid claim|auth session missing|refresh_token_not_found|invalid refresh token|session (has )?expired|not authenticated/i
const RLS_RE = /row[- ]level security|permission denied|not allowed to|new row violates/i

/**
 * Text that was not written for a person: database/library wording, stack-like text, codes. Used to decide whether an error's own message can
 * be shown (our SQL raises and edge functions use plain sentences) or has to be replaced.
 */
const TECHNICAL_RE = new RegExp(
  [
    'PGRST\\d+', 'SQLSTATE', 'violates (foreign key|unique|check|not-null)', 'relation "', 'column "', 'function public\\.',
    'row[- ]level security', 'duplicate key', 'permission denied', '\\bjwt\\b', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError',
    '\\bundefined\\b', '\\bnull\\b', 'is not a function', 'cannot read', 'unexpected token', 'unexpected end of', 'JSON',
    'failed to fetch', 'load failed', 'networkerror', 'network request failed', 'AbortError', 'TimeoutError', 'signal is aborted', // copy-ok: matches raw error text
    'HTTP \\d{3}', 'status code', 'non-2xx', '\\bat \\S+ \\(', 'syntax error', 'schema cache', 'ECONN', 'ERR_[A-Z_]+', 'Edge Function',
    'FunctionsHttpError', 'FunctionsFetchError', 'FunctionsRelayError', 'AuthApiError', 'AuthRetryableFetchError', 'AuthSessionMissingError',
    'auth session missing', 'refresh_token', 'violates', 'constraint', '\\bpg_', 'supabase', 'postgres', 'invalid input syntax', 'out of range',
    '^\\s*internal( server)? error', 'stack', 'object Object', 'invalid input value for enum', 'could not (serialize|obtain lock)', 'deadlock', 'statement timeout', // copy-ok: matches raw error text
  ].join('|'),
  'i',
)

/** True when `text` reads like a database, network or code message rather than a sentence meant for a person. */
export function looksTechnical(text: string | null | undefined): boolean {
  if (!text) return false
  const t = text.trim()
  if (!t) return false
  if (t.length > 220) return true
  if (/^[[{]/.test(t)) return true
  return TECHNICAL_RE.test(t)
}

/**
 * True when `text` is a sentence somebody wrote for a person: more than one word, starting like a sentence, with no database or code words.
 * A server's short answer ("refused", "not allowed") and a developer's message ("toMinorUnits: …") are not.
 */
export function writtenForPeople(text: string | null | undefined): boolean {
  const t = text?.trim() ?? ''
  return /\s/.test(t) && /^[^a-z]/.test(t) && !looksTechnical(t)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function partsOf(err: unknown): Parts {
  if (typeof err === 'string') return { message: err, code: '', hint: '', status: null, name: '' }
  if (!err || typeof err !== 'object') return { message: err == null ? '' : String(err), code: '', hint: '', status: null, name: '' }
  const e = err as Record<string, unknown>
  // A Response-like on FunctionsHttpError.context carries the status; callers may also attach a parsed body as `body` / `data`.
  const ctx = e.context && typeof e.context === 'object' ? (e.context as Record<string, unknown>) : null
  const body = e.body && typeof e.body === 'object' ? (e.body as Record<string, unknown>) : null
  const statusRaw = e.status ?? e.statusCode ?? ctx?.status
  const status = typeof statusRaw === 'number' ? statusRaw : typeof statusRaw === 'string' && /^\d{3}$/.test(statusRaw) ? Number(statusRaw) : null
  // Edge bodies are `{ success:false, error, message, code }`: `message` is the user-safe one.
  const bodyMessage = body ? str(body.message) || str(body.error) : ''
  const message = (err instanceof Error ? err.message : str(e.message)) || str(e.error) || str(e.error_description) || bodyMessage
  return {
    message: bodyMessage && looksTechnical(message) ? bodyMessage : message,
    code: str(e.code) || str(e.error_code) || (body ? str(body.code) : ''),
    hint: str(e.hint) || (body ? str(body.hint) : ''),
    status,
    name: str(e.name),
  }
}

const HINT_MESSAGES: Record<string, { kind: ErrorKind; title: string; next: string }> = {
  stale: { kind: 'conflict', title: 'Someone else changed this while you were editing it.', next: 'Reload to see the latest, then make your change again.' },
  stale_ledger: { kind: 'conflict', title: "The money changed while you were looking at it.", next: 'Reload to see the latest figures, then try again.' },
  payer_locked: { kind: 'refused', title: 'Only the person who paid, the person who added the expense or an organiser can change who paid.', next: 'Ask one of them to make the change.' },
  not_member: { kind: 'forbidden', title: "You're not on this trip.", next: 'Ask an organiser to add you.' },
  forbidden: { kind: 'forbidden', title: "You don't have permission to do that.", next: 'Ask an organiser if you think you should.' },
  not_signed_in: { kind: 'session', title: 'You need to sign in again.', next: 'Sign in, then try again. What you typed is kept on this screen.' },
  claims_closed: { kind: 'refused', title: 'Picking on this receipt has closed.', next: 'Ask whoever added it to reopen it.' },
  splits_dont_add_up: { kind: 'invalid', title: "The shares don't add up to the total.", next: 'Check the amounts, then save again.' },
  fx_rate_required: { kind: 'invalid', title: "We don't have an exchange rate for that day yet.", next: 'Enter the rate yourself, or try again in a moment.' },
  missing_rates: { kind: 'invalid', title: "Some expenses are missing an exchange rate.", next: 'Add the missing rates, then try again.' },
  expense_exists: { kind: 'conflict', title: 'That expense was already saved.', next: 'Reload to see it.' },
  unclaimed_receipts: { kind: 'refused', title: 'Some receipts still have items nobody has picked.', next: 'Finish picking them first.' },
  overclaimed_receipts: { kind: 'refused', title: 'Some receipt items are picked more than once.', next: 'Sort those out first.' },
  bad_amount: { kind: 'invalid', title: "That amount isn't valid.", next: 'Check it, then save again.' },
  bad_expense: { kind: 'invalid', title: "Something about that expense isn't valid.", next: 'Check the details, then save again.' },
  bad_splits: { kind: 'invalid', title: "Something about how it's shared isn't valid.", next: 'Check who is sharing it, then save again.' },
  bad_fx: { kind: 'invalid', title: "That exchange rate isn't valid.", next: 'Check it, then save again.' },
  bad_time_zone: { kind: 'invalid', title: "That time zone isn't valid.", next: 'Pick one from the list.' },
  invalid_booking: { kind: 'invalid', title: "Something about that booking isn't valid.", next: 'Check the details, then save again.' },
  invalid_option: { kind: 'invalid', title: "That choice isn't available any more.", next: 'Reload, then pick again.' },
  currency: { kind: 'invalid', title: "That currency doesn't match.", next: 'Check the currency, then save again.' },
  confirmed: { kind: 'refused', title: 'That is already confirmed.', next: 'Reload to see the latest.' },
  duplicate_payments: { kind: 'conflict', title: 'That payment was already recorded.', next: 'Reload to see it.' },
  no_profile: { kind: 'refused', title: "Your profile isn't set up yet.", next: 'Finish setting it up, then try again.' },
  holds_code: { kind: 'refused', title: "This has a door code or booking number in it, so it can't go in an email.", next: 'Take it out and try again. People who are going can see it in the app.' },
  not_authenticated: { kind: 'session', title: 'You need to sign in again.', next: 'Sign in, then try again. What you typed is kept on this screen.' },
}

/** Hints where the database's own sentence says more than ours (which person is not on the trip, who may do it, the limit). */
const OWN_WORDS_FIRST = new Set(['forbidden', 'not_member', 'bad_amount'])

/**
 * Our database functions refuse with a one-word hint and a sentence written for a person. Returns that sentence (tidied), or '' when the
 * error is not one of those, so that the SQLSTATE rules below never replace "A trip needs at least one organiser" with "isn't valid".
 */
function ownSentence(p: Parts): string {
  if (!/^[a-z]+(_[a-z]+)*$/.test(p.hint) || !/^[0-9A-Z]{5}$/.test(p.code)) return ''
  const text = p.message.trim()
  // An underscore means a column or field name got into the words.
  if (!/\s/.test(text) || looksTechnical(text) || /\w_\w/.test(text)) return ''
  return `${text.replace(/organizer/g, 'organiser').replace(/Organizer/g, 'Organiser')}${/[.!?]$/.test(text) ? '' : '.'}`
}

const KIND_BY_CODE: Record<string, ErrorKind> = { '42501': 'forbidden', '22023': 'invalid', '23514': 'invalid', '23505': 'conflict', P0002: 'not_found' }

function make(kind: ErrorKind, title: string, next: string, retryable: boolean, technical: string): FriendlyError {
  if (/reload/i.test(next) && typeof document !== 'undefined' && hasUnfinishedWork()) next = KEPT_ON_SCREEN
  return { kind, title, next, message: `${title} ${next}`.trim(), retryable, technical }
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

const SESSION_NEXT = 'Sign in again, then retry. What you typed is kept on this screen.'

/** Words for one failure. Never throws. */
export function friendlyError(err: unknown): FriendlyError {
  const p = partsOf(err)
  // A message that reached us as text only (a toast description) still names its SQLSTATE class in words.
  if (!p.code) {
    if (/duplicate key value/i.test(p.message)) p.code = '23505'
    else if (/violates foreign key/i.test(p.message)) p.code = '23503'
    else if (/violates (check|not-null)|null value in column/i.test(p.message)) p.code = '23514'
    else if (/invalid input syntax/i.test(p.message)) p.code = '22P02'
  }
  const technical = [p.name, p.code, p.status, p.message, p.hint].filter(Boolean).join(' | ') || String(err)
  const msg = p.message

  // 1. The database's own refusals (phase 4 hints): their wording is already written and tested.
  const refusal = refusalMessage({ hint: p.hint, message: p.message })
  if (refusal) return make('refused', refusal, '', false, technical)
  const byHint = p.hint ? HINT_MESSAGES[p.hint] : undefined
  const own = ownSentence(p)
  if (byHint && !(own && OWN_WORDS_FIRST.has(p.hint))) return make(byHint.kind, byHint.title, byHint.next, false, technical)
  if (own) return make(KIND_BY_CODE[p.code] ?? byHint?.kind ?? 'refused', own, '', false, technical)

  // 2. No connection at all.
  if (p.name === 'FunctionsFetchError' || OFFLINE_RE.test(msg) || (isOffline() && !p.status && !p.code && (!msg || looksTechnical(msg)))) {
    return isOffline()
      ? make('offline', "You're offline.", 'Reconnect, then try again.', true, technical)
      : make('offline', "We couldn't reach the server.", 'Check your connection, then try again.', true, technical)
  }

  // 3. Took too long (our own timeout, or the browser's).
  if (p.name === 'RequestTimeoutError' || p.name === 'TimeoutError' || p.name === 'AbortError' || (TIMEOUT_RE.test(msg) && !p.code) || p.status === 408 || p.status === 504 || p.code === '57014') {
    return make('timeout', 'That took too long, so we cannot be sure it went through.', "Your changes are still on this screen. Check your connection and try again.", true, technical)
  }

  // 4. Session ended or token rejected.
  if (p.status === 401 || p.code === 'PGRST301' || p.code === 'PGRST303' || p.code === 'refresh_token_not_found' || p.name === 'AuthSessionMissingError' || JWT_RE.test(msg)) {
    return make('session', 'Your sign-in has run out.', SESSION_NEXT, false, technical)
  }

  // 5. Not allowed.
  if (p.status === 403 || p.code === '42501' || RLS_RE.test(msg)) {
    return make('forbidden', "You don't have permission to do that.", 'Ask an organiser if you think you should.', false, technical)
  }

  // 6. Not there.
  if (p.status === 404 || p.code === 'PGRST116' || p.code === 'PGRST204') {
    return make('not_found', "We couldn't find that.", 'It may have been removed. Go back and try again.', false, technical)
  }

  // 7. Data rules.
  if (p.code === '23505') return make('conflict', 'That already exists.', 'Reload to see it.', false, technical)
  if (p.code === '23503') return make('conflict', "That is linked to something that has changed.", 'Reload, then try again.', false, technical)
  if (p.code === '40001' || p.code === '40P01' || p.code === '55P03') return make('conflict', 'Someone else was changing this at the same moment.', 'Try again in a few seconds.', true, technical)
  if (/^2[23][0-9A-Z]{3}$/.test(p.code) || p.code === '23514' || p.code === '23502') {
    return make('invalid', "Some of what you entered isn't valid.", 'Check it, then try again.', false, technical)
  }

  // 8. Limits and busy.
  if (p.status === 429 || p.code === 'rate_limited' || p.code === '53400') {
    return !looksTechnical(msg) && msg
      ? make('rate_limited', msg, '', true, technical)
      : make('rate_limited', "You've done that a lot in a short time.", 'Wait a minute, then try again.', true, technical)
  }
  if (p.code === 'busy' || p.status === 503) {
    return !looksTechnical(msg) && msg
      ? make('busy', msg, '', true, technical)
      : make('busy', "This is busy right now.", 'Try again in a minute.', true, technical)
  }

  // 9. Our side. A bare "internal error" says nothing a person could act on, so it is ours too.
  if ((p.status !== null && p.status >= 500) || /^(PGRST0|XX|53|57|58|08)/.test(p.code) || p.name === 'FunctionsRelayError' || (!p.code && /^\s*internal( server)? error\.?\s*$/i.test(msg))) {
    return make('server', "That didn't work, and it's our side, not you.", 'Try again in a minute.', true, technical)
  }

  // 10. A message written for people (our SQL raises, edge functions and screens use plain sentences): keep it.
  if (writtenForPeople(msg)) return make(p.code === 'P0001' ? 'refused' : 'unknown', msg, '', false, technical)

  return make('unknown', "Couldn't do that.", 'Try again, and if it keeps happening, reload the page.', false, technical)
}

/** The sentence-plus-next-step for a failure, as one string. */
export function friendlyMessage(err: unknown): string {
  return friendlyError(err).message
}

/**
 * Shows `text` as it is when it was written for a person, otherwise the friendly words for it. Used by the toast host so a screen that put
 * `error.message` into a toast still shows plain words.
 */
export function plainOrFriendly(text: string | null | undefined): string | undefined {
  if (!text) return undefined
  return looksTechnical(text) ? friendlyMessage(text) : text
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Loading a page's data (a trip, a receipt link): the four different reasons must not all read "not found".
// ---------------------------------------------------------------------------------------------------------------------------------------------

export type LoadFailureKind = 'not_found' | 'no_access' | 'offline' | 'server' | 'session'

export interface LoadFailureView {
  kind: LoadFailureKind
  title: string
  description: string
  /** Only a failure that may pass on its own offers Retry. */
  canRetry: boolean
}

/**
 * Why a page's load came back without data. `error` is what the query threw (null when it answered with no row: a trip that does not exist and a
 * trip you may not see look the same to the database, so that case says both).
 */
export function classifyLoadFailure(error: unknown, subject = 'trip'): LoadFailureView {
  if (error == null) {
    return {
      kind: 'not_found',
      title: `We can't find this ${subject}`,
      description: `It may have been deleted, or the link may be wrong. If you were meant to be on it, ask the organiser to invite you again.`,
      canRetry: false,
    }
  }
  const f = friendlyError(error)
  switch (f.kind) {
    case 'offline':
      return { kind: 'offline', title: "You're offline", description: 'We need a connection to load this. Check it, then try again.', canRetry: true }
    case 'timeout':
      return { kind: 'offline', title: 'This is taking too long to load', description: 'Your connection may be slow or have dropped. Try again.', canRetry: true }
    case 'session':
      return { kind: 'session', title: 'Please sign in again', description: 'Your sign-in has run out. Sign in, and you will come back to this page.', canRetry: false }
    case 'forbidden':
      return { kind: 'no_access', title: `You don't have access to this ${subject}`, description: 'Ask the organiser to add you to it.', canRetry: false }
    case 'not_found':
      return { kind: 'not_found', title: `We can't find this ${subject}`, description: 'It may have been deleted, or the link may be wrong.', canRetry: false }
    default:
      return { kind: 'server', title: `We couldn't load this ${subject}`, description: 'That was a problem on our side, not yours. Try again in a moment.', canRetry: true }
  }
}
