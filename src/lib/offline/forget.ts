/** Removing what this device keeps: at sign-out, when a different person signs in, and when the server refuses the sign-in. */
import { dbDestroy } from './db'
import { KEPT_FILES_CACHE, setSavedCopyAt } from './savedCopy'

export const APP_CACHE_PREFIX = 'trips-app-'

let generation = 0
/** Raised by every forget: a copy that was being written when it happened must not be written after all. */
export const savedGeneration = () => generation

/** The saved trips and the kept booking files. */
export async function forgetSavedCopies(): Promise<void> {
  generation++
  setSavedCopyAt(null)
  try {
    if (typeof caches !== 'undefined') await caches.delete(KEPT_FILES_CACHE)
  } catch {
    /* Cache Storage unavailable */
  }
  await dbDestroy()
}

/** The kept files of the app itself (public/sw.js). No personal data in them. */
export async function forgetKeptApp(): Promise<void> {
  try {
    if (typeof caches === 'undefined') return
    const names = await caches.keys()
    await Promise.all(names.filter((n) => n.startsWith(APP_CACHE_PREFIX)).map((n) => caches.delete(n)))
  } catch {
    /* Cache Storage unavailable */
  }
}
