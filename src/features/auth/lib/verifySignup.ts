import { verifyErrorMessage } from './inviteSignup'

/** The two Supabase Auth calls the verify step needs, injected so the decision logic is testable. */
export interface VerifyDeps {
  verifyOtp: (email: string, code: string) => Promise<{ userId: string | null; errorMessage?: string; existing?: boolean }>
  setPassword: (password: string) => Promise<{ errorMessage?: string }>
}

export type VerifyOutcome =
  | { ok: true; userId: string; passwordSaved: boolean; passwordNote: string | null; existing?: boolean }
  | { ok: false; message: string }

/** A new address is confirmed by the very code that signs it in; one confirmed long before belongs to an account they already had. */
const ALREADY_CONFIRMED_MS = 60_000

export function hadAccount(user: { email_confirmed_at?: string | null; last_sign_in_at?: string | null } | null | undefined): boolean {
  if (!user?.email_confirmed_at || !user.last_sign_in_at) return false
  return Date.parse(user.last_sign_in_at) - Date.parse(user.email_confirmed_at) > ALREADY_CONFIRMED_MS
}

/**
 * Final step of invitation sign-up: the person types the 6-digit code from their email (this is what proves the address is
 * theirs). In password mode the password is saved only now, once they are signed in, never before the address is proven.
 * A password that cannot be saved does not undo the account: the person is told how to add it later.
 */
export async function completeSignupVerification(
  input: { email: string; code: string; mode: 'otp' | 'password'; password: string },
  deps: VerifyDeps,
): Promise<VerifyOutcome> {
  const verified = await deps.verifyOtp(input.email, input.code)
  if (verified.errorMessage) return { ok: false, message: verifyErrorMessage(verified.errorMessage) }
  if (!verified.userId) return { ok: false, message: verifyErrorMessage(undefined) }
  // Somebody who already had an account (review 143 item 17): the code signed them in, and their password stays their own.
  if (verified.existing) return { ok: true, userId: verified.userId, passwordSaved: false, passwordNote: null, existing: true }
  if (input.mode !== 'password') return { ok: true, userId: verified.userId, passwordSaved: false, passwordNote: null }

  const saved = await deps.setPassword(input.password)
  if (saved.errorMessage) {
    return {
      ok: true,
      userId: verified.userId,
      passwordSaved: false,
      passwordNote: 'Your account is ready, but we couldn’t save your password. You can add one later from your profile, or sign in with an emailed code.',
    }
  }
  return { ok: true, userId: verified.userId, passwordSaved: true, passwordNote: null }
}
