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
import { isAuthRetryableFetchError, type Session, type User } from '@supabase/supabase-js'
import { supabase, type AuthState } from '../supabase'
import { queryClient } from '../queries/queryClient'
import { reportMyTimeZone } from '../time/myTimeZone'
import { fetchMyProfile } from '../queries/myProfile'
import { clearSessionEnded, signOutLooksInvoluntary } from './sessionEnded'
import { readStoredUser } from './storedSession'
import { markSignInRefused } from './signOutNotice'
import { forgetSavedCopies } from '../offline/forget'
import { claimDevice, forgetAfterForcedSignOut } from './traces'
import { sweepExpired } from '../offline/store'
import { hasUnfinishedWork } from '../unfinishedWork'
import { startedFromKeptPage } from '../offline/bootedFromKept'

/** How long to wait for the client before showing what is on this device to the person who is stored (a mountain: "online", and nothing answers). */
export const DEVICE_AFTER_MS = 3_000

// The person whose data the query cache holds. When the session ends, or a different person signs in on the same
// tab, the cache is emptied so nobody sees the previous person's trips, balances or messages.
let cacheOwnerId: string | null = null
export function resetQueryCacheOnAuthChange(event: string, userId: string | null): void {
  const switched = cacheOwnerId !== null && userId !== null && userId !== cacheOwnerId
  // Only when somebody's data can be in it. A stored sign-in refused as the app starts was never anybody here, and emptying the cache then
  // drops what a public page (the invite link) is still asking for, which leaves it loading for ever.
  if ((event === 'SIGNED_OUT' && (cacheOwnerId !== null || state.user !== null)) || switched) queryClient.clear()
  // Somebody else on this phone: what was saved for the last person goes too (signing out deletes it in lib/signOut.ts).
  if (switched) void forgetSavedCopies()
  cacheOwnerId = userId
}

let state: AuthState = { user: null, session: null, loading: true }
const listeners = new Set<() => void>()
let started = false
let unsubscribe: (() => void) | null = null
let zoneSyncedFor: string | null = null
let deviceTimer: ReturnType<typeof setTimeout> | null = null
let signingOut = false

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
        // The stored zone comes with your own whole row (`get_my_profile`). Where it cannot be read, nothing is written.
        const { row, full } = await fetchMyProfile(userId)
        if (!full) return
        await reportMyTimeZone((row as { time_zone?: string | null } | null)?.time_zone ?? null)
      } catch {
        // harmless: the trip's zone is used instead
      }
    })()
  }, 0)
}

/** The stored person, shown without a session: only when the client could not reach the server. A refused sign-in is no longer stored. */
function publishStoredUser(): boolean {
  const user = readStoredUser()
  if (!user) return false
  if (state.user?.id !== user.id) {
    claimDevice(user.id, user.email)
    if (cacheOwnerId === null) cacheOwnerId = user.id
    publish({ user, session: null, loading: false })
  }
  return true
}

/** A sign-out the person asked for is on its way: the client's SIGNED_OUT must not read as "your sign-in has ended". */
export function beginSignOut(): void {
  signingOut = true
}

/** Signed out on this device while the server could not be told and the page cannot be loaded again. */
export function signedOutOnThisDevice(): void {
  void supabase.auth.stopAutoRefresh?.()
  resetQueryCacheOnAuthChange('SIGNED_OUT', null)
  publish({ user: null, session: null, loading: false })
}

/** Something on screen that leaving would throw away: a form that says so, an open sheet with fields, or words in a box. */
function somethingTyped(): boolean {
  if (hasUnfinishedWork()) return true
  if (typeof document === 'undefined') return false
  return [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type]), input[type=text], input[type=number], input[type=email], input[type=tel], input[type=url]')].some(
    (field) => field.value.trim() !== '',
  )
}

function endSignIn(event: string): void {
  markSignInRefused()
  clearSessionEnded()
  resetQueryCacheOnAuthChange(event, null)
  zoneSyncedFor = null
  publish({ user: null, session: null, loading: false })
}

export function handleAuthEvent(event: string, session: Session | null): void {
  if (session?.user) {
    signingOut = false
    claimDevice(session.user.id, session.user.email)
  }
  // Whoever ended it, and whatever is on screen: what was saved for them leaves the phone (their unsent work stays, for them alone).
  if (event === 'SIGNED_OUT') void forgetAfterForcedSignOut({ ended: true })
  // No session, and the sign-in is still on the device: the client could not renew it (no network), it was not refused.
  if (!session && event !== 'SIGNED_OUT' && publishStoredUser()) return
  if (event === 'SIGNED_OUT' && state.user && !state.session && !signingOut) {
    // Shown from this device only, and the server has now refused the sign-in: nothing saved stays on screen or on the phone.
    endSignIn(event)
    return
  }
  if (event === 'SIGNED_OUT' && state.user && !signingOut && signOutLooksInvoluntary()) {
    // The sign-in ran out underneath the person. With something half written the screen is kept and the banner explains; with nothing to lose,
    // their trip does not stay on screen.
    if (somethingTyped()) publish(state.loading ? { ...state, loading: false } : state)
    else endSignIn(event)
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
    // Now, not once the client has answered: with no signal that takes half a minute, and what is past its 60 days must not be shown first.
    const here = readStoredUser()
    if (here) void sweepExpired(here.id)
    // Offline the client spends up to 30 seconds trying to renew an expired token: do not wait for it.
    if (navigator.onLine === false || startedFromKeptPage()) publishStoredUser()
    else deviceTimer = setTimeout(() => { if (state.loading) publishStoredUser() }, DEVICE_AFTER_MS)
    void supabase.auth.getSession().then(({ data: { session }, error }) => {
      if (deviceTimer) clearTimeout(deviceTimer)
      if (session?.user) claimDevice(session.user.id, session.user.email)
      // No sign-in at all: it may have been refused while nothing was listening, so nothing saved stays.
      else if (!readStoredUser()) void forgetAfterForcedSignOut({ ended: false })
      if (cacheOwnerId === null) cacheOwnerId = session?.user.id ?? null
      // An auth event may already have answered (INITIAL_SESSION); only fill in when nothing has.
      if (state.loading) {
        if (!session && (navigator.onLine === false || !error || isAuthRetryableFetchError(error)) && publishStoredUser()) return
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
  if (deviceTimer) clearTimeout(deviceTimer)
  deviceTimer = null
  signingOut = false
  started = false
  state = { user: null, session: null, loading: true }
  cacheOwnerId = null
  zoneSyncedFor = null
  listeners.clear()
}
