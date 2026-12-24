/**
 * What the app writes on this device for a signed-in person outside the saved copy (lib/offline), and how it is taken away again:
 *   - signing out, or deleting the account, takes all of it (lib/signOut.ts);
 *   - a sign-in that ends by itself (refused by the server, or ended in another tab) takes all of it except what the person was still writing
 *     (form drafts, expenses kept to add later), which only they can see and is there when they sign in again;
 *   - somebody ELSE signing in takes the last person's too, drafts included. Their unsent expenses stay, filed under their id, unseen.
 */
import { forgetSavedCopies } from '../offline/forget'

/** Key prefixes the app writes to localStorage for a signed-in person. */
export const LOCAL_STORAGE_PREFIXES = ['draft:', 'trips:', 'trips.', 'trips-chat-', 'proposal-applied:']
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
 *   wipe  trips-chat-*, proposal-applied:*   which of this person's assistant actions were undone / asked about / applied
 *   wipe  draft:* (form drafts, kept in localStorage), confirm-payment-*, receipt-claim-*, retro-recap:*, plan-expanded-days:*, expenseFeed:*   drafts, payment and receipt tokens, view state
 * Not touched at all (no matching prefix): the sign-in itself, app-update-reload-attempt, chunk-reload-attempted, theme.
 */
export const KEEP_ON_SIGN_OUT = ['trips:avatar-refresh-hint-dismissed'] as const
export const SHARE_TARGET_CACHE = 'trips-share-target-v1'

/** Whose data is on this device: the last person who was signed in here and did not sign out. */
export const DEVICE_OWNER_KEY = 'trips-device-owner'

type KeyedStore = Pick<Storage, 'length' | 'key' | 'removeItem'>

/** Removes every key that starts with one of the prefixes, unless `keep` names it. Never throws (blocked storage is simply skipped). */
export function removeKeysWithPrefix(store: KeyedStore | null, prefixes: readonly string[], keep: readonly string[] | ((key: string) => boolean) = []): number {
  if (!store) return 0
  const kept = typeof keep === 'function' ? keep : (k: string) => keep.includes(k)
  let removed = 0
  try {
    const keys: string[] = []
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k && !kept(k) && prefixes.some((p) => k.startsWith(p))) keys.push(k)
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

export function safeStore(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return typeof window !== 'undefined' ? window[kind] : null
  } catch {
    return null
  }
}

export async function forgetShared(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete(SHARE_TARGET_CACHE)
  } catch {
    /* Cache Storage unavailable */
  }
}

/** Kept when the person has not asked to leave: their unsent work, a sign-up half way through, and links opened in this tab. */
const unfinished = (k: string) =>
  (KEEP_ON_SIGN_OUT as readonly string[]).includes(k) || ['draft:', 'trips.kept-expense.', 'trips:pending-signup', 'confirm-payment-', 'receipt-claim-'].some((p) => k.startsWith(p))

function owner(): string | null {
  try {
    return safeStore('localStorage')?.getItem(DEVICE_OWNER_KEY) ?? null
  } catch {
    return null
  }
}

/**
 * The sign-in ended without the person asking. `ended` = the client said so just now; without it this is a start that found no sign-in at all
 * (the server refused it while no page was listening, or nobody has ever signed in).
 */
export async function forgetAfterForcedSignOut({ ended }: { ended: boolean }): Promise<void> {
  if (ended || owner()) {
    removeKeysWithPrefix(safeStore('localStorage'), LOCAL_STORAGE_PREFIXES, unfinished)
    removeKeysWithPrefix(safeStore('sessionStorage'), SESSION_STORAGE_PREFIXES, unfinished)
  }
  await Promise.all([ended ? forgetShared() : null, forgetSavedCopies()])
}

/** Somebody is signed in here. If the last person was somebody else and never signed out, what was theirs goes first. */
export function claimDevice(userId: string, email?: string): void {
  const previous = owner()
  try {
    safeStore('localStorage')?.setItem(DEVICE_OWNER_KEY, userId)
  } catch {
    /* blocked storage: nothing is kept there either */
  }
  if (!previous || previous === userId) return
  const theirs = (k: string) => {
    if ((KEEP_ON_SIGN_OUT as readonly string[]).includes(k) || k.startsWith(`draft:${userId}:`) || k.startsWith('trips.kept-expense.')) return true
    if (k.startsWith('confirm-payment-') || k.startsWith('receipt-claim-')) return true
    if (k !== 'trips:pending-signup') return false
    try {
      const pending = JSON.parse(safeStore('localStorage')?.getItem(k) ?? 'null') as { email?: string } | null
      return !!email && pending?.email?.trim().toLowerCase() === email.trim().toLowerCase()
    } catch {
      return false
    }
  }
  removeKeysWithPrefix(safeStore('localStorage'), LOCAL_STORAGE_PREFIXES, theirs)
  removeKeysWithPrefix(safeStore('sessionStorage'), SESSION_STORAGE_PREFIXES, theirs)
  void forgetShared()
  void forgetSavedCopies()
}
