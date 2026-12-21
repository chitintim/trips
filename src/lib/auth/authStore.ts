/**
 * The one place that listens to Supabase auth. Before this, every component that called useAuth() (58 of them) opened its own
 * getSession() + onAuthStateChange() pair and kept its own copy of the user, so two screens could disagree for a moment and every token
 * renewal re-rendered all of them with a "new" user object.
 *
 * Rules:
 *   - one subscription for the whole app, started once (by AuthProvider, or by the first useAuth() when no provider is mounted);
 *   - `user` keeps the same object while it is the same person with the same `updated_at`, and `session` keeps the same object while its
 *     access token is unchanged, so effects that depend on them do not re-run on every renewal;
 *   - the query cache is emptied when the session ends deliberately or a different person signs in (nobody sees the last person's data);
 *   - when the sign-in ends BY ITSELF (the token could not be renewed: see sessionEnded.ts) the page and what was typed on it are kept:
 *     state keeps the last person, the banner says "Your sign-in has ended", and signing in again (here or in another tab) carries on;
 *   - once per person per tab, the device's time zone is saved to their profile if it differs (emails then show times on their clock).
 */
import type { Session, User } from '@supabase/supabase-js'
import { supabase, type AuthState } from '../supabase'
import { queryClient } from '../queries/queryClient'
import { reportMyTimeZone } from '../time/myTimeZone'
import { clearSessionEnded, signOutLooksInvoluntary } from './sessionEnded'

// The person whose data the query cache holds. When the session ends, or a different person signs in on the same
// tab, the cache is emptied so nobody sees the previous person's trips, balances or messages.
let cacheOwnerId: string | null = null
export function resetQueryCacheOnAuthChange(event: string, userId: string | null): void {
  const switched = cacheOwnerId !== null && userId !== null && userId !== cacheOwnerId
  if (event === 'SIGNED_OUT' || switched) queryClient.clear()
  cacheOwnerId = userId
}

let state: AuthState = { user: null, session: null, loading: true }
const listeners = new Set<() => void>()
let started = false
let unsubscribe: (() => void) | null = null
let zoneSyncedFor: string | null = null

/** The next state for a session, reusing the previous objects when nothing a screen could care about changed. */
export function nextAuthState(prev: AuthState, session: Session | null): AuthState {
  const user: User | null = session?.user ?? null
  const sameUser = !!user && !!prev.user && user.id === prev.user.id && user.updated_at === prev.user.updated_at
  const sameSession = !!session && !!prev.session && session.access_token === prev.session.access_token
  if (!prev.loading && sameUser && sameSession) return prev
  if (!prev.loading && !user && !prev.user && !prev.session) return prev
  return {
    user: sameUser ? prev.user : user,
    session: sameSession ? prev.session : session,
    loading: false,
  }
}

function publish(next: AuthState) {
  if (next === state) return
  state = next
  listeners.forEach((l) => l())
}

function syncTimeZone(userId: string) {
  if (zoneSyncedFor === userId) return
  zoneSyncedFor = userId
  // Off the auth callback's stack: Supabase warns about calling its own methods from inside it.
  setTimeout(() => {
    void (async () => {
      try {
        // `users.time_zone` exists once the time-zones migration is applied; before that the read fails and nothing is written.
        const { data, error } = await supabase.from('users').select('time_zone' as never).eq('id', userId).maybeSingle()
        if (error) return
        await reportMyTimeZone((data as { time_zone?: string | null } | null)?.time_zone ?? null)
      } catch {
        // harmless: the trip's zone is used instead
      }
    })()
  }, 0)
}

export function handleAuthEvent(event: string, session: Session | null): void {
  if (event === 'SIGNED_OUT' && state.user && signOutLooksInvoluntary()) {
    // The sign-in ran out underneath the person. Keep the screen; the banner explains.
    publish(state.loading ? { ...state, loading: false } : state)
    return
  }
  resetQueryCacheOnAuthChange(event, session?.user.id ?? null)
  if (session) clearSessionEnded()
  if (event === 'SIGNED_OUT') zoneSyncedFor = null
  publish(nextAuthState(state, session))
  if (session?.user) syncTimeZone(session.user.id)
}

export const authStore = {
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot: (): AuthState => state,
  /** Idempotent: the first call opens the single subscription. */
  start: (): void => {
    if (started) return
    started = true
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (cacheOwnerId === null) cacheOwnerId = session?.user.id ?? null
      // An auth event may already have answered (INITIAL_SESSION); only fill in when nothing has.
      if (state.loading) {
        publish(nextAuthState(state, session))
        if (session?.user) syncTimeZone(session.user.id)
      }
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => handleAuthEvent(event, session))
    unsubscribe = () => subscription.unsubscribe()
  },
}

/** Test-only: forget everything, including the subscription. */
export function __resetAuthStoreForTests(): void {
  unsubscribe?.()
  unsubscribe = null
  started = false
  state = { user: null, session: null, loading: true }
  cacheOwnerId = null
  zoneSyncedFor = null
  listeners.clear()
}
