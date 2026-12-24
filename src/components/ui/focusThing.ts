/** Sends the focus to what comes next after an action removed, or moved past, the control that had it. A heading or a card can take it too. */
export function focusThing(target: HTMLElement | null | undefined) {
  if (!target) return
  if (!target.matches('a[href], button, input, select, textarea, [tabindex]')) target.setAttribute('tabindex', '-1')
  target.focus({ preventScroll: true })
  target.scrollIntoView?.({ block: 'nearest' })
}
