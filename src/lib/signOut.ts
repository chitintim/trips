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
import {
  DEVICE_OWNER_KEY, KEEP_ON_SIGN_OUT, LOCAL_STORAGE_PREFIXES, SESSION_STORAGE_PREFIXES, SHARE_TARGET_CACHE, forgetShared, removeKeysWithPrefix, safeStore,
} from './auth/traces'

/** How long to wait for the server before signing out on this device alone. */
export const SIGN_OUT_TIMEOUT_MS = 8_000

export { removeKeysWithPrefix, KEEP_ON_SIGN_OUT, LOCAL_STORAGE_PREFIXES, SESSION_STORAGE_PREFIXES, SHARE_TARGET_CACHE }

/**
 * Everything this device keeps about the person except the sign-in itself. `keepAppFiles` leaves the app's own files (no personal data) kept,
 * so that the sign-in page can still open without signal.
 */
export async function clearLocalTraces({ keepAppFiles = false }: { keepAppFiles?: boolean } = {}): Promise<void> {
  queryClient.clear()
  removeKeysWithPrefix(safeStore('localStorage'), LOCAL_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  removeKeysWithPrefix(safeStore('sessionStorage'), SESSION_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  try {
    safeStore('localStorage')?.removeItem(DEVICE_OWNER_KEY)
  } catch {
    /* blocked storage */
  }
  await forgetShared()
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
      await forgetSavedCopies()
      signedOutOnThisDevice()
      return { error: null }
    }
  } else {
    if (result.error && !result.error.message?.includes('Auth session missing')) return { error: result.error }
  }
  // Again, now that the sign-in is off the device: until then another open tab could still save a copy.
  await forgetSavedCopies()
  // A full replace (not a history push) so Back does not return to a signed-in screen.
  window.location.replace(appPath('login'))
  return { error: null }
}
