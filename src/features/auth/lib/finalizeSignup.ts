import { supabase } from '../../../lib/supabase'
import { reportError } from '../../../lib/reportError'
import { AnyAvatarData } from '../../../types'

/**
 * Shared post-auth signup finalization (2026-07 signup-flow bug sweep).
 *
 * Both signup paths -- the in-page OTP/password flow in Signup.tsx and the
 * magic-link callback in AuthCallback.tsx (a user who clicks the emailed
 * link instead of typing the 6-digit code lands there already signed in,
 * having skipped Signup's own finalize step entirely) -- must run the same
 * three writes after the auth user exists:
 *
 *   1. users profile update (name + avatar) -- idempotent, safe to re-run.
 *   2+3. redeem_invitation(code) -- ONE server call that marks the invitation
 *      used AND puts the person on the trip, all or nothing, for the signed-in
 *      person only (W2-E, BUG-PEOPLE-10). The same person repeating it is fine.
 *      The old two-call route (mark_invitation_used, then assign_user_to_trip)
 *      is kept only for a stored sign-up that has no code, or a database that
 *      does not have redeem_invitation yet.
 *
 * Failures are never swallowed: every one is reported via reportError so
 * telemetry fires, and profile/invitation failures are surfaced to the
 * caller as `ok: false` so the UI can show a visible error with a retry
 * instead of silently advancing (the original bug: all three steps
 * console.error'd and continued, leaving accounts with null profiles and
 * unconsumed invitations).
 *
 * The supabase client is injected (structurally typed below) so the
 * decision logic is unit-testable without network -- see
 * finalizeSignup.test.ts.
 */

/** Minimal structural slice of the supabase client this module needs. */
export interface FinalizeClient {
  from(table: 'users'): {
    update(values: Record<string, unknown>): {
      eq(column: 'id', value: string): PromiseLike<{ error: { message: string } | null }>
    }
    select(columns: 'full_name'): {
      eq(column: 'id', value: string): {
        maybeSingle(): PromiseLike<{ data: { full_name: string | null } | null; error: { message: string } | null }>
      }
    }
  }
  rpc(
    fn: 'mark_invitation_used' | 'assign_user_to_trip' | 'redeem_invitation',
    args: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string; hint?: string } | null }>
}

export interface FinalizeSignupInput {
  userId: string
  invitationId: string
  tripId: string | null
  /** The invitation code the person typed. With it the invitation is redeemed in one call; without it (an older stored sign-up) the old two calls run. */
  code?: string | null
  /** Column values for the users-row profile update (name + avatar fields). */
  profileUpdate: Record<string, unknown>
}

export interface FinalizeSignupResult {
  /** False when a step the user must not silently lose (profile update or
   * invitation consumption) failed -- the caller should show an error with
   * a retry rather than advancing. */
  ok: boolean
  /** Human-readable messages for the failed fatal steps (empty when ok). */
  errors: string[]
}

export async function finalizeSignup(
  input: FinalizeSignupInput,
  client: FinalizeClient = supabase as unknown as FinalizeClient
): Promise<FinalizeSignupResult> {
  const { userId, invitationId, tripId, profileUpdate, code } = input
  const errors: string[] = []

  // 1. Profile update. Idempotent, so a retry just rewrites the same
  // values. If it fails but the row already has a full_name (populated by
  // the new-user trigger from the auth signup metadata), tolerate it --
  // the profile isn't actually lost.
  const { error: profileError } = await client.from('users').update(profileUpdate).eq('id', userId)
  if (profileError) {
    reportError(profileError, 'signup:profile-update')
    const { data: existing } = await client.from('users').select('full_name').eq('id', userId).maybeSingle()
    if (!existing?.full_name) {
      errors.push('We couldn’t save your profile.')
    }
  }

  // 2. With the code: one call that does both the "used" mark and the trip place. Refusals (used by someone else, expired) are plain messages and fatal; a
  // database without the function yet falls through to the old route below.
  let redeemed = false
  if (code && code.trim()) {
    const { error: redeemError } = await client.rpc('redeem_invitation', { p_code: code.trim() })
    if (!redeemError) {
      redeemed = true
    } else if (redeemError.code === 'PGRST202' || redeemError.code === '42883') {
      reportError(redeemError, 'signup:redeem-missing')
    } else {
      reportError(redeemError, 'signup:redeem-invitation')
      errors.push(redeemError.message || 'We couldn’t register your invitation.')
      return { ok: false, errors }
    }
  }

  // 2 (old route). Consume the invitation. An RPC-level error is fatal (retryable);
  // `false` means the invitation was already used -- on a retry that's this
  // same user, and we can't distinguish who consumed it from the client, so
  // it's reported as a non-fatal warning rather than blocking the account
  // that already exists.
  const { data: invitationMarked, error: invitationError } = redeemed
    ? { data: true, error: null }
    : await client.rpc('mark_invitation_used', {
        p_invitation_id: invitationId,
        p_user_id: userId,
      })
  if (invitationError) {
    reportError(invitationError, 'signup:mark-invitation-used')
    errors.push('We couldn’t register your invitation.')
  } else if (!invitationMarked) {
    reportError(new Error(`mark_invitation_used returned false for invitation ${invitationId}`), 'signup:invitation-already-used')
  }

  // 3. Trip assignment (best-effort: the account and invitation state are
  // intact either way, and assign_user_to_trip is safe to re-run -- but
  // never silent).
  if (tripId && !redeemed) {
    const { error: assignError } = await client.rpc('assign_user_to_trip', {
      p_invitation_id: invitationId,
      p_user_id: userId,
    })
    if (assignError) reportError(assignError, 'signup:assign-user-to-trip')
  }

  return { ok: errors.length === 0, errors }
}

/**
 * Pending-signup payload persisted to localStorage when the OTP is
 * requested, so a user who completes auth via the emailed magic link
 * (bypassing Signup's in-page verify step) can still be finalized by
 * reconcilePendingSignup below. The photo-avatar File is deliberately
 * absent -- not serializable; those users keep the default avatar and can
 * set a photo from their profile.
 */
export interface PendingSignupPayload {
  invitationId: string
  /** The invitation code (absent in a payload stored by an older version of the app). */
  code?: string
  tripId: string | null
  firstName: string
  lastName: string
  avatarData: AnyAvatarData | null
}

const PENDING_SIGNUP_KEY = 'trips:pending-signup'

export function storePendingSignup(payload: PendingSignupPayload): void {
  try {
    localStorage.setItem(PENDING_SIGNUP_KEY, JSON.stringify(payload))
  } catch {
    // Quota/private-mode failures: the in-page flow still works without it.
  }
}

export function readPendingSignup(): PendingSignupPayload | null {
  try {
    const raw = localStorage.getItem(PENDING_SIGNUP_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingSignupPayload>
    if (typeof parsed.invitationId !== 'string' || typeof parsed.firstName !== 'string' || typeof parsed.lastName !== 'string') {
      return null
    }
    return {
      invitationId: parsed.invitationId,
      code: typeof parsed.code === 'string' ? parsed.code : undefined,
      tripId: typeof parsed.tripId === 'string' ? parsed.tripId : null,
      firstName: parsed.firstName,
      lastName: parsed.lastName,
      avatarData: (parsed.avatarData as AnyAvatarData | undefined) ?? null,
    }
  } catch {
    return null
  }
}

export function clearPendingSignup(): void {
  try {
    localStorage.removeItem(PENDING_SIGNUP_KEY)
  } catch {
    // Ignore -- worst case the payload lingers until the next reconcile.
  }
}

/** Builds the users-row update for a stored pending payload (mirrors
 * Signup.tsx's finalizeAccount shape, minus the photo branch). */
export function profileUpdateFromPending(pending: PendingSignupPayload): Record<string, unknown> {
  const update: Record<string, unknown> = {
    first_name: pending.firstName,
    last_name: pending.lastName,
    full_name: `${pending.firstName} ${pending.lastName}`,
  }
  if (pending.avatarData) {
    update.avatar_data = pending.avatarData
    update.avatar_url = null
  }
  return update
}

/**
 * Magic-link reconciliation: if a signed-in user has a stored pending
 * signup payload and their users row was never finalized (null full_name),
 * run the same finalize steps the in-page flow would have. Clears the
 * stored payload on success so it can't replay. Returns true when a
 * finalize actually ran and succeeded.
 */
export async function reconcilePendingSignup(
  userId: string,
  client: FinalizeClient = supabase as unknown as FinalizeClient
): Promise<boolean> {
  const pending = readPendingSignup()
  if (!pending) return false

  const { data: row, error: rowError } = await client.from('users').select('full_name').eq('id', userId).maybeSingle()
  if (rowError) {
    reportError(rowError, 'signup:reconcile-profile-check')
    return false
  }
  if (row?.full_name) {
    // Already finalized (e.g. the in-page verify completed) -- just clean up.
    clearPendingSignup()
    return false
  }

  const result = await finalizeSignup(
    {
      userId,
      invitationId: pending.invitationId,
      tripId: pending.tripId,
      code: pending.code,
      profileUpdate: profileUpdateFromPending(pending),
    },
    client
  )
  if (result.ok) clearPendingSignup()
  return result.ok
}
