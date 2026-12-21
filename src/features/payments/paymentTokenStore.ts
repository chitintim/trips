/**
 * Keeps the emailed token out of the address bar and history.
 *
 * New emails carry the token in the address FRAGMENT: /confirm-payment#t=<token>&a=yes|no. A fragment is never
 * sent to a web server, a log or a referrer, so the token stays on the device. Emails sent before that change
 * carry /confirm-payment?t=<token>&a=yes|no (a query string), and those links stay valid for their 14 days, so
 * the query form is still read (the fragment wins when both are present). On load the page reads the token once,
 * keeps it in memory, remembers it in sessionStorage (this tab only, so a refresh still works) and rewrites the
 * address to /confirm-payment. Pure functions over an injected storage so they are unit-testable.
 */

export const TOKEN_STORAGE_KEY = 'confirm-payment-token'
export const ANSWER_STORAGE_KEY = 'confirm-payment-answer'

const hintOf = (v: string | null | undefined): 'yes' | 'no' | null => (v === 'yes' || v === 'no' ? v : null)

type Store = Pick<Storage, 'getItem' | 'setItem'>

/** sessionStorage can be missing or throw (private windows, blocked site data). */
export function safeSessionStorage(): Store | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null
  } catch {
    return null
  }
}

export function tokenFromSearch(search: string): string | null {
  const t = new URLSearchParams(search).get('t')
  return t && t.length > 0 ? t : null
}

export function answerFromSearch(search: string): 'yes' | 'no' | null {
  return hintOf(new URLSearchParams(search).get('a'))
}

/** Reads `t` and `a` out of a fragment such as `#t=abc&a=yes` (the new emails). */
export function parseHashToken(hash: string): { token: string | null; answer: 'yes' | 'no' | null } {
  const params = hash.replace(/^#/, '')
  return { token: tokenFromSearch(params), answer: answerFromSearch(params) }
}

/** The link's parameters: the fragment (`#t=..&a=..`) when it carries a token, else the query string (`?t=..`, old emails). */
function linkParams(search: string, hash: string): string {
  const fromHash = hash.replace(/^#/, '')
  return tokenFromSearch(fromHash) ? fromHash : search
}

/**
 * The token (and the answer hint) for this page view: the URL's, else the ones remembered by this tab.
 * `fromUrl` is true when the URL carried either, so the caller strips the address bar.
 */
export function captureToken(search: string, store: Store | null, hash = ''): { token: string | null; answer: 'yes' | 'no' | null; fromUrl: boolean } {
  const params = linkParams(search, hash)
  const fromUrl = tokenFromSearch(params)
  if (fromUrl) {
    const answer = answerFromSearch(params)
    try {
      store?.setItem(TOKEN_STORAGE_KEY, fromUrl)
      store?.setItem(ANSWER_STORAGE_KEY, answer ?? '')
    } catch {
      /* a refresh will not work in this browser; the in-memory token still does */
    }
    return { token: fromUrl, answer, fromUrl: true }
  }
  try {
    const kept = store?.getItem(TOKEN_STORAGE_KEY) ?? null
    if (!kept) return { token: null, answer: null, fromUrl: new URLSearchParams(params).has('a') }
    return { token: kept, answer: hintOf(store?.getItem(ANSWER_STORAGE_KEY)), fromUrl: false }
  } catch {
    return { token: null, answer: null, fromUrl: false }
  }
}

/** The tokenless address (honours the app's base path, e.g. "/" or "/trips/"). */
export function cleanConfirmPath(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, '')}/confirm-payment`
}

const REFERRER_META = 'meta[data-confirm-payment-referrer]'

/** Adds `<meta name="referrer" content="no-referrer">`; returns the function that removes it. */
export function applyNoReferrer(doc: Document): () => void {
  const meta = doc.createElement('meta')
  meta.name = 'referrer'
  meta.content = 'no-referrer'
  meta.setAttribute('data-confirm-payment-referrer', '')
  doc.head.appendChild(meta)
  return () => doc.head.querySelectorAll(REFERRER_META).forEach((m) => m.remove())
}
