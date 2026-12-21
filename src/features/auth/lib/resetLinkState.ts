/**
 * What the "set a new password" page shows. The form appears only for someone who really came from a reset
 * email: either Supabase announced a password recovery, or the address carried the recovery marker and a session
 * now exists. Being signed in is not enough (otherwise anyone at an unlocked phone could just open /reset-password),
 * and a link that came back with an error (expired, used twice) says so instead of showing a form.
 */

export type ResetHashKind = 'recovery' | 'error' | 'none'
export type ResetLinkView = 'checking' | 'form' | 'expired'

/** Reads the address fragment Supabase puts on the link: `#access_token=..&type=recovery` or `#error=..&error_code=otp_expired`. */
export function resetHashKind(hash: string): ResetHashKind {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  if (params.get('error') || params.get('error_code') || params.get('error_description')) return 'error'
  if (params.get('type') === 'recovery') return 'recovery'
  return 'none'
}

export interface ResetLinkFacts {
  hashKind: ResetHashKind
  /** Supabase fired PASSWORD_RECOVERY for this page view. */
  recoveryEventSeen: boolean
  /** Supabase fired SIGNED_OUT while the page was open. */
  signedOutSeen: boolean
  /** There is a session right now. */
  sessionPresent: boolean
  /** The wait for a recovery signal is over (3 seconds). */
  timedOut: boolean
}

export function resetLinkView(f: ResetLinkFacts): ResetLinkView {
  if (f.recoveryEventSeen) return 'form'
  if (f.hashKind === 'error' || f.signedOutSeen) return 'expired'
  if (f.hashKind === 'recovery' && f.sessionPresent) return 'form'
  return f.timedOut ? 'expired' : 'checking'
}
