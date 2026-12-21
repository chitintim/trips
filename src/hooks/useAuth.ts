import { useEffect, useState } from 'react'
import { supabase, AuthState, SignUpCredentials, SignInCredentials } from '../lib/supabase'
import { queryClient } from '../lib/queries/queryClient'
import { APP_BASE, appPath } from '../lib/appPath'

// The person whose data the query cache holds. When the session ends, or a different person signs in on the same
// tab, the cache is emptied so nobody sees the previous person's trips, balances or messages. (Shared by every
// useAuth() caller so it works whichever component is mounted.)
let cacheOwnerId: string | null = null
export function resetQueryCacheOnAuthChange(event: string, userId: string | null): void {
  const switched = cacheOwnerId !== null && userId !== null && userId !== cacheOwnerId
  if (event === 'SIGNED_OUT' || switched) queryClient.clear()
  cacheOwnerId = userId
}

export function useAuth() {
  const [authState, setAuthState] = useState<AuthState>({
    user: null,
    session: null,
    loading: true,
  })

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (cacheOwnerId === null) cacheOwnerId = session?.user.id ?? null
      setAuthState({
        user: session?.user ?? null,
        session: session,
        loading: false,
      })
    })

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      resetQueryCacheOnAuthChange(event, session?.user.id ?? null)
      setAuthState({
        user: session?.user ?? null,
        session: session,
        loading: false,
      })
    })

    return () => subscription.unsubscribe()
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
