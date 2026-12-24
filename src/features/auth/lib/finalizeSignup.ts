import { supabase } from '../../../lib/supabase'
import { acceptInvitation, InvitationRefused } from './acceptInvitation'
import { reportError } from '../../../lib/reportError'
import { AnyAvatarData } from '../../../types'

/**
 * Shared post-auth signup finalization.
 *
 * Both sign-up paths -- the in-page code entry in Signup.tsx and the email-link callback in AuthCallback.tsx (someone who clicks the link instead of typing the
 * 6-digit code lands there already signed in, having skipped Signup's own finish) -- must do the same two writes once the person is signed in:
 *
 *   1. users profile update (name + avatar) -- idempotent, safe to re-run.
 *   2. acceptInvitation(code) -- ONE server call that uses the invitation and puts the person on the trip, all or nothing (join_trip_via_link for an
 *      organiser's link, redeem_invitation for a single-use code). The same person repeating it is fine, and a failure never burns the code.
 *
 * Failures are never swallowed: every one is reported via reportError, and both are surfaced to the caller as `ok: false` so the screen can show a visible
 * error with "Try again" instead of silently advancing.
 *
 * The client and the accept call are injected so the decisions are unit-testable without network -- see finalizeSignup.test.ts.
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
}

export type Accept = (code: string) => Promise<{ tripId: string | null }>

export interface FinalizeSignupInput {
  userId: string
  /** The invitation code the person typed. Absent only in a sign-up stored by an older version of the app. */
  code?: string | null
  /** Column values for the users-row profile update (name + avatar fields). Null for somebody who already had an account: theirs stays. */
  profileUpdate: Record<string, unknown> | null
}

export interface FinalizeSignupResult {
  /** False when a step the person must not silently lose (profile update or the invitation) failed -- show an error with a retry rather than advancing. */
  ok: boolean
  /** Human-readable messages for the failed steps (empty when ok). */
  errors: string[]
  /** True when the server refused the code for good (used by someone else, expired, switched off): retrying will not help. */
  refused: boolean
}

export async function finalizeSignup(
  input: FinalizeSignupInput,
  client: FinalizeClient = supabase as unknown as FinalizeClient,
  accept: Accept = acceptInvitation
): Promise<FinalizeSignupResult> {
  const { userId, profileUpdate, code } = input
  const errors: string[] = []
  let refused = false

  // 1. Profile update. Idempotent, so a retry just rewrites the same values. If it fails but the row already has a full_name (populated by the new-user trigger
  // from the sign-up details), tolerate it -- the profile isn't actually lost.
  const { error: profileError } = profileUpdate ? await client.from('users').update(profileUpdate).eq('id', userId) : { error: null }
  if (profileError) {
    reportError(profileError, 'signup:profile-update')
    const { data: existing } = await client.from('users').select('full_name').eq('id', userId).maybeSingle()
    if (!existing?.full_name) {
      errors.push('We couldn’t save your profile.')
    }
  }

  // 2. The invitation.
  if (code && code.trim()) {
    try {
      await accept(code)
    } catch (err) {
      reportError(err, 'signup:accept-invitation')
      refused = err instanceof InvitationRefused
      errors.push(refused ? (err as Error).message : 'We couldn’t register your invitation.')
    }
  } else {
    // Nothing to use up: the code was never stored. The account is fine and the invite link still works when opened again.
    reportError(new Error('pending sign-up has no invitation code'), 'signup:no-code')
  }

  return { ok: errors.length === 0, errors, refused }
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
  /** The address the account was made for, so a later sign-in by someone else on this device does not pick the payload up. */
  email?: string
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
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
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
 * Email-link reconciliation: a signed-in person with a stored pending sign-up gets the same finish the in-page flow would have run. The new-user trigger already
 * fills full_name from the sign-up details, so the name cannot say whether the invitation was used: the stored address decides whose payload it is (an older
 * payload with no address counts only while the profile has no name). Accepting is safe to repeat. The payload is cleared on success, and also when the
 * server refuses the code for good. Returns true when a finalize ran and succeeded.
 */
export async function reconcilePendingSignup(
  userId: string,
  userEmail: string | null | undefined,
  client: FinalizeClient = supabase as unknown as FinalizeClient,
  accept: Accept = acceptInvitation,
  /** They had an account before this invitation: only the invitation is accepted. */
  existing = false
): Promise<boolean> {
  const pending = readPendingSignup()
  if (!pending) return false

  if (pending.email) {
    if (pending.email.trim().toLowerCase() !== (userEmail ?? '').trim().toLowerCase()) return false
  } else {
    const { data: row, error: rowError } = await client.from('users').select('full_name').eq('id', userId).maybeSingle()
    if (rowError) {
      reportError(rowError, 'signup:reconcile-profile-check')
      return false
    }
    if (row?.full_name) {
      clearPendingSignup()
      return false
    }
  }

  const result = await finalizeSignup({ userId, code: pending.code, profileUpdate: existing ? null : profileUpdateFromPending(pending) }, client, accept)
  if (result.ok || result.refused) clearPendingSignup()
  return result.ok
}
