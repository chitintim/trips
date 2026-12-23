import { useSyncExternalStore } from 'react'

/**
 * Whether what is on screen comes from the copy saved on this device, and from when (ms since epoch). `null` = live data.
 * Set by the gate that puts the saved copy back (P1); read by the offline banner, and by anything that must not act on old data (a link that says
 * "that isn't on the list any more", a warning about a change).
 */
let savedAt: number | null = null
const listeners = new Set<() => void>()

export function setSavedCopyAt(at: number | null): void {
  if (at === savedAt) return
  savedAt = at
  listeners.forEach((l) => l())
}
export const savedCopyAt = (): number | null => savedAt

export function useSavedCopyAt(): number | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    savedCopyAt,
    () => null
  )
}

/** Cache Storage name for booking files kept on this device. Sign-out deletes it, together with the saved copy. */
export const KEPT_FILES_CACHE = 'trips-kept-files-v1'
