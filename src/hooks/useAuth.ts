import { useEffect, useSyncExternalStore } from 'react'
import { supabase, SignUpCredentials, SignInCredentials } from '../lib/supabase'
import { APP_BASE, appPath } from '../lib/appPath'
import { authStore, resetQueryCacheOnAuthChange } from '../lib/auth/authStore'
import { clearSessionEnded } from '../lib/auth/sessionEnded'

// Kept as an export from here: signOut.test.ts and older imports use this path.
export { resetQueryCacheOnAuthChange }

/**
 * The signed-in person and the sign-in/out calls. All callers share ONE auth subscription (src/lib/auth/authStore.ts, started by
 * AuthProvider in main.tsx, or by the first caller when there is no provider, e.g. in a test), so `user` and `session` are the same
 * objects everywhere and only change when the person or the token really does.
 */
export function useAuth() {
  const authState = useSyncExternalStore(authStore.subscribe, authStore.getSnapshot, authStore.getSnapshot)

  useEffect(() => {
    authStore.start()
  }, [])

  const signUp = async (credentials: SignUpCredentials) => {
    const { data, error } = await supabase.auth.signUp({
      email: credentials.email,
      password: credentials.password,
      options: {
        ...credentials.options,
        emailRedirectTo: `${window.location.origin}${APP_BASE}`,
      },
    })
    return { user: data.user, session: data.session, error }
  }

  const signIn = async (credentials: SignInCredentials) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: credentials.email,
      password: credentials.password,
    })
    return { user: data.user, session: data.session, error }
  }

  const signOut = async () => {
    // A deliberate sign-out is never mistaken for the sign-in running out.
    clearSessionEnded()
    const { error } = await supabase.auth.signOut()
    // Ignore "Auth session missing" error - user is already signed out
    if (error && error.message?.includes('Auth session missing')) {
      return { error: null }
    }
    return { error }
  }

  const resetPassword = async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}${appPath('reset-password')}`,
    })
    return { error }
  }

  /**
   * "Email me a code": send a 6-digit OTP to an existing account's email.
   * `shouldCreateUser: false` so this never silently creates a new
   * unregistered account from the login screen (invitation-only signup
   * stays the only way to create a user).
   */
  const requestEmailOtp = async (email: string) => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    })
    return { error }
  }

  /** Verify the 6-digit code sent by requestEmailOtp, completing sign-in. */
  const verifyEmailOtp = async (email: string, token: string) => {
    const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' })
    return { user: data.user, session: data.session, error }
  }

  /**
   * OTP-first invitation signup: send a code to an email that does NOT
   * have an account yet (shouldCreateUser: true creates the auth user on
   * verify, without requiring a password).
   *
   * `metadata` (first_name/last_name/avatar_data) is passed through as
   * `options.data` -- raw_user_meta_data consumed by the new-user trigger,
   * mirroring the password `signUp` path above -- so an OTP signup never
   * creates a bare auth user with an empty profile row.
   */
  const requestSignupOtp = async (email: string, metadata?: Record<string, unknown>) => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, data: metadata },
    })
    return { error }
  }

  return {
    user: authState.user,
    session: authState.session,
    loading: authState.loading,
    signUp,
    signIn,
    signOut,
    resetPassword,
    requestEmailOtp,
    verifyEmailOtp,
    requestSignupOtp,
  }
}
