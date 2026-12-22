/**
 * Is there something on screen a reload would throw away? An open sheet or dialog with fields in it, or a form that has said it holds unsaved changes.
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
  // A sheet counts only when it has something to fill in: the sheet whose own code failed to load is open too, and it has nothing to lose.
  return unsaved > 0 || (openModalCount() > 0 && !!document.querySelector('[role="dialog"] :is(input, textarea, select)'))
}
