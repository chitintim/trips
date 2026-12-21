import { createClient, SupabaseClient, User, Session, AuthError } from '@supabase/supabase-js'
import { Database } from '../types/database.types'
import { CLIENT_INFO } from './appVersion'
import { createTimeoutFetch } from './errors/fetchTimeout'
import { markSessionEnded } from './auth/sessionEnded'

// Re-export Database type for convenience
export type { Database }

// Environment variables
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables. Please check your .env file.')
}

// Create and export the Supabase client with proper typing. The build id rides in the EXISTING X-Client-Info header (PostgREST exposes
// it to the database as request.headers, so old builds can be told apart from new ones). Do NOT add a new header name: browsers
// preflight it and every edge function's CORS allow-list (supabase/functions/_shared/cors.ts) would have to list it, or every
// functions.invoke call would fail.
// Every request goes through createTimeoutFetch (src/lib/errors/fetchTimeout.ts): a time limit per kind of request, a "still trying" signal when
// one is slow, and one silent token renewal + repeat of a request the server answered with 401. flowType stays the default (implicit): the
// password-reset and invitation emails carry tokens in the address fragment (src/features/auth/lib/resetLinkState.ts, AuthCallback.tsx);
// PKCE would need those pages reworked first and breaks a link opened on a second device.
let hadSessionOnLastRenewal = false
let renewing: Promise<string | null> | null = null
function renewAccessToken(): Promise<string | null> {
  // One renewal at a time: several requests can get a 401 together.
  renewing ??= (async () => {
    try {
      const { data: current } = await supabase.auth.getSession()
      hadSessionOnLastRenewal = !!current.session
      if (!current.session) return null
      const { data, error } = await supabase.auth.refreshSession()
      return error ? null : (data.session?.access_token ?? null)
    } finally {
      setTimeout(() => { renewing = null }, 0)
    }
  })()
  return renewing
}

export const supabase: SupabaseClient<Database> = createClient<Database>(
  supabaseUrl,
  supabaseAnonKey,
  {
    global: {
      headers: { 'X-Client-Info': CLIENT_INFO },
      fetch: createTimeoutFetch({
        refreshToken: renewAccessToken,
        onSessionEnded: () => { if (hadSessionOnLastRenewal) markSessionEnded() },
        onRefreshRejected: () => markSessionEnded(),
      }),
    },
  }
)

// Auth-related types
export type { User, Session, AuthError }

export interface AuthState {
  user: User | null
  session: Session | null
  loading: boolean
}

export interface SignUpCredentials {
  email: string
  password: string
  options?: {
    data?: {
      [key: string]: any
    }
  }
}

export interface SignInCredentials {
  email: string
  password: string
}

export interface AuthResponse {
  user: User | null
  session: Session | null
  error: AuthError | null
}
