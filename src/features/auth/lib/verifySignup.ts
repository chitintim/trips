import { verifyErrorMessage } from './inviteSignup'

/** The two Supabase Auth calls the verify step needs, injected so the decision logic is testable. */
export interface VerifyDeps {
  verifyOtp: (email: string, code: string) => Promise<{ userId: string | null; errorMessage?: string }>
  setPassword: (password: string) => Promise<{ errorMessage?: string }>
}

export type VerifyOutcome =
  | { ok: true; userId: string; passwordSaved: boolean; passwordNote: string | null }
  | { ok: false; message: string }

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
