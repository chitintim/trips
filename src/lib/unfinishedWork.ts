/**
 * Is there something on screen a reload would throw away? An open sheet or dialog, or a form that has said it holds unsaved changes.
 * The self-healing reloads (lib/chunkRecovery.ts and index.html) ask before reloading by themselves.
 */
import { openModalCount } from '../components/ui/Modal/modalStack'

let unsaved = 0

/** Call while a form holds unsaved changes; returns the function that takes the mark away again. */
export function markUnsaved(): () => void {
  unsaved++
  let released = false
  return () => {
    if (released) return
    released = true
    unsaved--
  }
}

export function hasUnsavedChanges(): boolean {
  return unsaved > 0
}

export function hasUnfinishedWork(): boolean {
  return unsaved > 0 || openModalCount() > 0
}
