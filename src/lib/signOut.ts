/**
 * One way to sign out, so nothing of the last person is left on a shared phone or tablet.
 *
 * Clears the in-memory query cache, the saved bits in localStorage / sessionStorage that belong to a person
 * (drafts, applied-suggestion marks, payment and receipt tokens, dismissed cards), the share-target cache (which can
 * hold shared photos) and the booking files kept on the device (tickets with names and barcodes), then signs out and goes to the login page with a full replace (no flash of a missing page).
 */
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { queryClient } from './queries/queryClient'
import { appPath } from './appPath'
import { beginSignOut, signedOutOnThisDevice } from './auth/authStore'
import { removeStoredSession } from './auth/storedSession'
import { markSignedOutHere } from './auth/signOutNotice'
import { clearSessionEnded } from './auth/sessionEnded'
import { APP_CACHE_PREFIX, forgetKeptApp, forgetSavedCopies } from './offline/forget'

/** How long to wait for the server before signing out on this device alone. */
export const SIGN_OUT_TIMEOUT_MS = 8_000

/** Key prefixes the app writes to localStorage for a signed-in person. */
export const LOCAL_STORAGE_PREFIXES = ['draft:', 'trips:', 'trips.', 'trips-chat-undone', 'proposal-applied:']
/** Key prefixes the app writes to sessionStorage for a signed-in person (form drafts, tokens, view state). */
export const SESSION_STORAGE_PREFIXES = [
  'draft:',
  'confirm-payment-',
  'receipt-claim-',
  'retro-recap:',
  'plan-expanded-days:',
  'expenseFeed:',
  'trips:',
  'trips.',
]
/**
 * Keys under the prefixes above that are pure device preferences, so they SURVIVE sign-out (decided key by key):
 *   keep  trips:avatar-refresh-hint-dismissed   (localStorage)   one-time "refresh your avatar" hint, a yes/no flag with no content
 * Everything else under the prefixes is wiped, on purpose, because it records what THIS person did or holds their data:
 *   wipe  trips:pending-signup            first and last name and invitation of a half-finished signup (would be applied to the NEXT person who signs in)
 *   wipe  trips:companion-dismissals:*, trips.today.dismissed.*   cards this person dismissed (the next person on a shared phone must see theirs)
 *   wipe  trips.announcements.session-dismissed, trips.landing.redirect-prompted   what this person has already been shown
 *   wipe  trips-chat-undone, proposal-applied:*   which of this person's assistant actions were undone / applied
 *   wipe  draft:* (form drafts, kept in localStorage), confirm-payment-*, receipt-claim-*, retro-recap:*, plan-expanded-days:*, expenseFeed:*   drafts, payment and receipt tokens, view state
 * Not touched at all (no matching prefix): the sign-in itself, app-update-reload-attempt, chunk-reload-attempted, theme.
 */
export const KEEP_ON_SIGN_OUT = ['trips:avatar-refresh-hint-dismissed'] as const
export const SHARE_TARGET_CACHE = 'trips-share-target-v1'

type KeyedStore = Pick<Storage, 'length' | 'key' | 'removeItem'>

/** Removes every key that starts with one of the prefixes, except the exact keys in `keep`. Never throws (blocked storage is simply skipped). */
export function removeKeysWithPrefix(store: KeyedStore | null, prefixes: readonly string[], keep: readonly string[] = []): number {
  if (!store) return 0
  let removed = 0
  try {
    const keys: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && !keep.includes(k) && prefixes.some((p) => k.startsWith(p))) keys.push(k)
    }
    for (const k of keys) {
      store.removeItem(k)
      removed++
    }
  } catch {
    /* blocked storage: nothing to clear */
  }
  return removed
}

function safeStore(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return typeof window !== 'undefined' ? window[kind] : null
  } catch {
    return null
  }
}

/**
 * Everything this device keeps about the person except the sign-in itself. `keepAppFiles` leaves the app's own files (no personal data) kept,
 * so that the sign-in page can still open without signal.
 */
export async function clearLocalTraces({ keepAppFiles = false }: { keepAppFiles?: boolean } = {}): Promise<void> {
  queryClient.clear()
  removeKeysWithPrefix(safeStore('localStorage'), LOCAL_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  removeKeysWithPrefix(safeStore('sessionStorage'), SESSION_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  try {
    if (typeof caches !== 'undefined') await caches.delete(SHARE_TARGET_CACHE)
  } catch {
    /* Cache Storage unavailable */
  }
  // The saved trips, and the booking files kept on the device (tickets with names and barcodes).
  await forgetSavedCopies()
  if (!keepAppFiles) await forgetKeptApp()
}

/** Whether a page load would be answered without signal. */
async function hasKeptApp(): Promise<boolean> {
  try {
    return (await caches.keys()).some((n) => n.startsWith(APP_CACHE_PREFIX))
  } catch {
    return false
  }
}

/**
 * The server's sign-out, or 'unreachable'. supabase-js KEEPS the stored session when the network fails, so the next start would sign the
 * person back in: the caller then removes it from the device itself.
 */
async function signOutOnServer(): Promise<{ error: Error | null } | 'unreachable'> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'unreachable'
  let timer: ReturnType<typeof setTimeout> | undefined
  const gaveUp = new Promise<'unreachable'>((resolve) => { timer = setTimeout(() => resolve('unreachable'), SIGN_OUT_TIMEOUT_MS) })
  try {
    const result = await Promise.race([supabase.auth.signOut(), gaveUp])
    if (result !== 'unreachable' && result.error && isAuthRetryableFetchError(result.error)) return 'unreachable'
    return result
  } finally {
    clearTimeout(timer)
  }
}

/** Signs out. Returns an error only when signing out really failed (an already-ended session counts as success). */
export async function signOutAndLeave(): Promise<{ error: Error | null }> {
  // A deliberate sign-out is never mistaken for the sign-in running out.
  clearSessionEnded()
  beginSignOut()
  await clearLocalTraces({ keepAppFiles: true })
  const result = await signOutOnServer()
  if (result === 'unreachable') {
    removeStoredSession()
    markSignedOutHere()
    // With no signal and no kept app, loading the sign-in page would end on the browser's error page: change the screen in place.
    if (typeof navigator !== 'undefined' && navigator.onLine === false && !(await hasKeptApp())) {
      signedOutOnThisDevice()
      return { error: null }
    }
  } else {
    if (result.error && !result.error.message?.includes('Auth session missing')) return { error: result.error }
  }
  // A full replace (not a history push) so Back does not return to a signed-in screen.
  window.location.replace(appPath('login'))
  return { error: null }
}
