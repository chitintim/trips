/** The id of Today's notes, whichever way they are drawn (their heading says "Latest note" or "Pinned notes"; a finished trip folds them away). */
export const NOTES_ANCHOR = 'trip-notes'

/**
 * Brings Today's notes into view after search opened one. An older note is behind "All notes" (or the "Notes from the trip" row of a finished
 * trip), which is opened for it. Today draws these once its data is there, so it is tried for a few seconds. Returns the way to stop.
 */
export function showNotes(): () => void {
  let tries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const attempt = () => {
    const at = document.getElementById(NOTES_ANCHOR)
    if (!at) {
      if (++tries < 80) timer = setTimeout(attempt, 60)
      return
    }
    const buttons = [...at.querySelectorAll<HTMLButtonElement>('button')]
    const folded = buttons.find((b) => b.textContent?.trim() === 'Notes from the trip')
    if (folded?.getAttribute('aria-expanded') === 'false') folded.click()
    const all = buttons.find((b) => /^All notes \(/.test(b.textContent?.trim() ?? ''))
    all?.click()
    at.scrollIntoView({ block: 'start' })
  }
  attempt()
  return () => clearTimeout(timer)
}
