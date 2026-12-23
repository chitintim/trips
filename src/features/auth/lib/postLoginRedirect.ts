/**
 * Deep-link preservation through auth (UX_REDESIGN Part 2 "Landing rules"):
 * ProtectedRoute stashes the blocked location in `state.from`; BOTH login
 * paths (password and OTP) must round-trip the user back to the EXACT
 * original URL — path + query + hash — claim/join links being the critical
 * case. Pure, unit-tested.
 */

export interface FromLocationLike {
  pathname?: string
  search?: string
  hash?: string
}

export function resolvePostLoginDestination(state: unknown, fallback = '/'): string {
  const from = (state as { from?: FromLocationLike } | null | undefined)?.from
  if (!from?.pathname) return fallback
  // A dead link's error is not part of where they were going.
  return `${from.pathname}${from.search ?? ''}${isExpiredLinkHash(from.hash) ? '' : (from.hash ?? '')}`
}

/** `#error=…&error_code=otp_expired`: what an emailed link that has run out comes back with. */
export function isExpiredLinkHash(hash: string | undefined): boolean {
  return new URLSearchParams((hash ?? '').replace(/^#/, '')).get('error_code') === 'otp_expired'
}

/** Sign-in was reached by an expired emailed link: said by AuthCallback, or still readable from the address the person was stopped at. */
export function cameByExpiredLink(state: unknown): boolean {
  const s = state as { linkExpired?: boolean; from?: FromLocationLike } | null | undefined
  return !!s?.linkExpired || isExpiredLinkHash(s?.from?.hash)
}

/** The sign-up page, carrying the invitation code when the person came from /join/<CODE>. */
export function signupPathFor(state: unknown): string {
  const code = /^\/join\/([^/?#]+)$/.exec(resolvePostLoginDestination(state, '').split(/[?#]/)[0])?.[1]
  return code ? `/signup?code=${code}` : '/signup'
}
