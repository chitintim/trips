/**
 * Brings Today's notes into view after search opened one. An older note is behind "All notes" (or the "Notes from the trip" row of a finished
 * trip), which is opened for it. Today draws these once its data is there, so it is tried for a few seconds. Returns the way to stop.
 */
export function showNotes(): () => void {
  let tries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const attempt = () => {
    const main = document.querySelector('main')
    const buttons = [...(main?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    const folded = buttons.find((b) => b.textContent?.trim() === 'Notes from the trip')
    const heading = [...(main?.querySelectorAll<HTMLElement>('h2') ?? [])].find((h) => h.textContent?.trim() === 'Latest note')
    const at = folded ?? heading?.closest('section')
    if (!at) {
      if (++tries < 80) timer = setTimeout(attempt, 60)
      return
    }
    if (folded?.getAttribute('aria-expanded') === 'false') folded.click()
    const all = buttons.find((b) => /^All notes \(/.test(b.textContent?.trim() ?? ''))
    all?.click()
    at.scrollIntoView({ block: 'start' })
  }
  attempt()
  return () => clearTimeout(timer)
}
