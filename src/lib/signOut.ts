/**
 * One way to sign out, so nothing of the last person is left on a shared phone or tablet.
 *
 * Clears the in-memory query cache, the saved bits in localStorage / sessionStorage that belong to a person
 * (drafts, applied-suggestion marks, payment and receipt tokens, dismissed cards), the share-target cache (which can
 * hold shared photos) and the booking files kept on the device (tickets with names and barcodes), then signs out and goes to the login page with a full replace (no flash of a missing page).
 */
import { supabase } from './supabase'
import { queryClient } from './queries/queryClient'
import { appPath } from './appPath'
import { KEPT_FILES_CACHE } from './offline/savedCopy'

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

/** Everything this device keeps about the person except the sign-in itself. */
export async function clearLocalTraces(): Promise<void> {
  queryClient.clear()
  removeKeysWithPrefix(safeStore('localStorage'), LOCAL_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  removeKeysWithPrefix(safeStore('sessionStorage'), SESSION_STORAGE_PREFIXES, KEEP_ON_SIGN_OUT)
  for (const name of [SHARE_TARGET_CACHE, KEPT_FILES_CACHE]) {
    try {
      if (typeof caches !== 'undefined') await caches.delete(name)
    } catch {
      /* Cache Storage unavailable */
    }
  }
}

/** Signs out. Returns an error only when signing out really failed (an already-ended session counts as success). */
export async function signOutAndLeave(): Promise<{ error: Error | null }> {
  await clearLocalTraces()
  const { error } = await supabase.auth.signOut()
  if (error && !error.message?.includes('Auth session missing')) return { error }
  // A full replace (not a history push) so Back does not return to a signed-in screen.
  window.location.replace(appPath('login'))
  return { error: null }
}
