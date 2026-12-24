/**
 * A ticked to-do leaves its list, and the focus would fall to the page. Call this as it is ticked: when the row goes, the focus follows it where it
 * moved to (same id), else moves to the next row, else to the list's heading (else to `fallback`). Nothing happens if the focus was not on the row, or the person has moved on since.
 */
export function keepFocusWhenItLeaves(fallback?: () => HTMLElement | null) {
  if (typeof document === 'undefined') return
  const row = document.activeElement?.closest<HTMLElement>('[data-row]')
  if (!row) return
  const section = row.closest<HTMLElement>('section')
  const rows = [...(section?.querySelectorAll<HTMLElement>('[data-row]') ?? [])]
  const after = rows.slice(rows.indexOf(row) + 1)
  const heading = section?.querySelector<HTMLElement>('h2, h3') ?? null
  const dialog = row.closest<HTMLElement>('[role="dialog"]')

  const settle = () => {
    if (row.isConnected) return false
    const active = document.activeElement
    // Somewhere of their own choosing: leave it there.
    if (active && active !== document.body && active !== dialog && active.isConnected) return true
    const moved = row.id ? document.getElementById(row.id)?.querySelector<HTMLElement>('input, button, a[href]') : null
    // Folded away (under "Done"): not somewhere the focus can go.
    const next = (moved?.checkVisibility?.() ?? true) ? moved : null
    const target =
      next ??
      after.find((r) => r.isConnected)?.querySelector<HTMLElement>('input, button, a[href]') ??
      (heading?.isConnected ? heading : (fallback?.() ?? (dialog?.isConnected ? dialog.querySelector<HTMLElement>('h2') : null)))
    if (!target) return true
    if (!target.matches('input, button, a[href], [tabindex]')) target.setAttribute('tabindex', '-1')
    target.focus({ preventScroll: true })
    return true
  }
  const observer = new MutationObserver(() => {
    if (settle()) observer.disconnect()
  })
  observer.observe(document.body, { childList: true, subtree: true })
  // A row that never leaves (the save failed) stops being watched.
  setTimeout(() => observer.disconnect(), 15_000)
}
