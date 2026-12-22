import { useCallback, useEffect, useRef, useState } from 'react'

// ============================================================================
// CONSTANTS
// ============================================================================

/** Default draft time-to-live: restore only if saved less than this long ago. */
export const DEFAULT_DRAFT_TTL_MS = 24 * 60 * 60 * 1000 // 24h

/** Debounce window for persisting draft writes to storage. */
const SAVE_DEBOUNCE_MS = 300

/** Who the drafts belong to when nobody is signed in (sign-up, join). */
export const ANON_DRAFT_OWNER = 'anon'

const KEY_PREFIX = 'draft:'

function storageKey(key: string, owner: string): string {
  return `${KEY_PREFIX}${owner}:${key}`
}

// ----------------------------------------------------------------------------
// Whose drafts are these? Drafts live in localStorage (they survive a closed
// tab or a phone that reloaded the page while the keyboard was up), so they
// are filed under the signed-in person's id: someone else signing in on the
// same browser never sees them.
// ----------------------------------------------------------------------------

let draftOwner: string = ANON_DRAFT_OWNER
let trackingStarted = false

export function setDraftOwner(userId: string | null | undefined): void {
  draftOwner = userId || ANON_DRAFT_OWNER
}

export function getDraftOwner(): string {
  return draftOwner
}

/**
 * Start following the signed-in person (once per page load) and sweep drafts
 * that are past their time-to-live. Safe to call from every hook mount.
 */
export function ensureDraftOwnerTracking(): void {
  if (trackingStarted || typeof window === 'undefined') return
  trackingStarted = true
  purgeExpiredDrafts()
  void import('../supabase').then(({ supabase }) => {
    void supabase.auth.getSession().then(({ data }) => setDraftOwner(data.session?.user.id))
    supabase.auth.onAuthStateChange((_event, session) => setDraftOwner(session?.user.id))
  })
}

// ============================================================================
// PURE STORAGE HELPERS
// (extracted so they can be unit-tested without mounting a React hook)
// ============================================================================

export interface DraftEnvelope<T> {
  values: T
  savedAt: number
}

function store(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * Persist a draft envelope to localStorage under `draft:${owner}:${key}`.
 * JSON-safe values only. Storage quota / serialization errors are swallowed
 * (no-op fallback) — draft persistence is a nice-to-have, never a hard
 * requirement for the form to keep working.
 */
export function saveDraft<T>(key: string, values: T, now: number = Date.now(), owner: string = draftOwner): void {
  try {
    const envelope: DraftEnvelope<T> = { values, savedAt: now }
    window.localStorage.setItem(storageKey(key, owner), JSON.stringify(envelope))
  } catch {
    // Quota exceeded, storage disabled, circular value, etc. — silently no-op.
  }
}

/**
 * Load a previously saved draft for `key`, if any, and if it is still within
 * `ttlMs` of its save time. Returns null when there is nothing usable
 * (missing, malformed, or expired) and clears expired/malformed entries.
 */
export function loadDraft<T>(
  key: string,
  ttlMs: number = DEFAULT_DRAFT_TTL_MS,
  now: number = Date.now(),
  owner: string = draftOwner
): T | null {
  try {
    const raw = window.localStorage.getItem(storageKey(key, owner))
    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<DraftEnvelope<T>>
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.savedAt !== 'number' ||
      !('values' in parsed)
    ) {
      clearDraft(key, owner)
      return null
    }

    const age = now - parsed.savedAt
    if (age < 0 || age > ttlMs) {
      clearDraft(key, owner)
      return null
    }

    return parsed.values as T
  } catch {
    return null
  }
}

/** Remove a draft from localStorage. Silently no-ops on storage errors. */
export function clearDraft(key: string, owner: string = draftOwner): void {
  try {
    window.localStorage.removeItem(storageKey(key, owner))
  } catch {
    // Storage disabled/unavailable — nothing to clear.
  }
}

/**
 * Remove every draft (any owner) that is older than `ttlMs` or unreadable.
 * localStorage never expires on its own, so without this a draft would sit
 * on the phone for ever.
 */
export function purgeExpiredDrafts(ttlMs: number = DEFAULT_DRAFT_TTL_MS, now: number = Date.now()): void {
  const s = store()
  if (!s) return
  try {
    const stale: string[] = []
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)
      if (!k || !k.startsWith(KEY_PREFIX)) continue
      try {
        const env = JSON.parse(s.getItem(k) ?? 'null') as Partial<DraftEnvelope<unknown>> | null
        if (!env || typeof env.savedAt !== 'number' || now - env.savedAt > ttlMs || now - env.savedAt < 0) stale.push(k)
      } catch {
        stale.push(k)
      }
    }
    stale.forEach((k) => s.removeItem(k))
  } catch {
    // Storage went away mid-sweep; nothing more to do.
  }
}

// ============================================================================
// HOOK
// ============================================================================

export interface UseFormDraftOptions<T = unknown> {
  /** Milliseconds a saved draft remains valid for restoration. Default 24h. */
  ttlMs?: number
  /**
   * When false, disables draft persistence entirely: no restore-on-mount and
   * no debounced saves. Use for EDIT forms, which must always seed from the
   * record being edited, never from a stale autosaved draft (Form & Flow
   * Standard §5.2). Default true.
   */
  enabled?: boolean
  /**
   * When false, a stored draft is not restored on mount (`initial` wins), but
   * what the person then does is still saved. Use it when the form opens with
   * data they have just produced, such as a scan. Default true.
   */
  restore?: boolean
  /**
   * Optional gate: when it returns false for the current values, nothing is
   * written and any stored draft for the key is removed. Use it to keep an
   * untouched form from leaving an "empty" draft behind.
   */
  shouldPersist?: (values: T) => boolean
}

export interface UseFormDraftResult<T> {
  values: T
  setValues: React.Dispatch<React.SetStateAction<T>>
  updateField: <K extends keyof T>(name: K, value: T[K]) => void
  clearDraft: () => void
  isRestored: boolean
}

/**
 * Draft-persists a form's values to localStorage (filed under the signed-in person) as the user types
 * (debounced 300ms), restoring them on mount if a draft was saved less than
 * `ttlMs` (default 24h) ago. Call `clearDraft()` on successful submit (or
 * explicit discard) so the next mount starts fresh.
 *
 * Values must be JSON-safe (no functions, Dates, Files, etc).
 */
export function useFormDraft<T>(
  key: string,
  initial: T,
  opts: UseFormDraftOptions<T> = {}
): UseFormDraftResult<T> {
  const ttlMs = opts.ttlMs ?? DEFAULT_DRAFT_TTL_MS
  const enabled = opts.enabled ?? true
  ensureDraftOwnerTracking()
  const restore = opts.restore ?? true

  // Lazy-init so restoration only ever runs once, at mount, per key.
  const [{ values, isRestored }, setState] = useState<{ values: T; isRestored: boolean }>(() => {
    const restored = enabled && restore ? loadDraft<T>(key, ttlMs) : null
    return restored !== null ? { values: restored, isRestored: true } : { values: initial, isRestored: false }
  })

  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const shouldPersistRef = useRef(opts.shouldPersist)
  shouldPersistRef.current = opts.shouldPersist

  // Debounced persistence whenever values change.
  useEffect(() => {
    if (!enabled) return

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
    }

    saveTimeoutRef.current = setTimeout(() => {
      if (shouldPersistRef.current && !shouldPersistRef.current(values)) {
        clearDraft(key)
        return
      }
      saveDraft(key, values)
    }, SAVE_DEBOUNCE_MS)

    return () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current)
      }
    }
     
  }, [key, values, enabled])

  const setValues: React.Dispatch<React.SetStateAction<T>> = useCallback((update) => {
    setState((prev) => ({
      values: typeof update === 'function' ? (update as (prev: T) => T)(prev.values) : update,
      isRestored: prev.isRestored,
    }))
  }, [])

  const updateField = useCallback(<K extends keyof T>(name: K, value: T[K]) => {
    setState((prev) => ({
      values: { ...prev.values, [name]: value },
      isRestored: prev.isRestored,
    }))
  }, [])

  const clearDraftFn = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current)
      saveTimeoutRef.current = null
    }
    clearDraft(key)
  }, [key])

  return { values, setValues, updateField, clearDraft: clearDraftFn, isRestored }
}
