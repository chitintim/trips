import { verifyErrorMessage } from './inviteSignup'
import type { SignupFlow } from './signupFlow'

/** The two Supabase Auth calls the verify step needs, injected so the decision logic is testable. */
export interface VerifyDeps {
  verifyOtp: (email: string, code: string) => Promise<{ userId: string | null; errorMessage?: string; existing?: boolean }>
  setPassword: (password: string) => Promise<{ errorMessage?: string }>
}

export type VerifyOutcome =
  | { ok: true; userId: string; passwordSaved: boolean; passwordNote: string | null; existing?: boolean }
  | { ok: false; message: string }

/** Only for a sign-up the server did not mark: a new address is confirmed by the very code that signs it in. */
const ALREADY_CONFIRMED_MS = 60_000

interface SignedInUser {
  email_confirmed_at?: string | null
  last_sign_in_at?: string | null
  /** Written by the server only; a person cannot change their own. */
  app_metadata?: Record<string, unknown> | null
}

/**
 * Was this account already somebody's when this sign-up began? `flow` is the sign-up under way (./signupFlow): an account carrying its mark was
 * not. With a server that marks, one without it was. Only when nothing says (no sign-up kept, or an older server) do the two times decide.
 */
export function hadAccount(user: SignedInUser | null | undefined, flow?: SignupFlow | null): boolean {
  const marks = user?.app_metadata?.signup_flows
  if (flow && Array.isArray(marks) && marks.includes(flow.token)) return false
  if (flow?.recorded) return true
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
