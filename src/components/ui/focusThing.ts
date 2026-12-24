/** A box the person types or chooses in, or one control of its own. Anything else with an id is a group of them. */
export const isField = (el: Element) => el.matches('input, select, textarea, button, a[href]')

const CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], input:checked'
const CONTROL = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

/**
 * Sends the focus to what comes next after an action removed, or moved past, the control that had it. A heading or a card can take it too.
 * A group of choices passes it on: to the chosen one, else the first that can be used.
 */
export function focusThing(target: HTMLElement | null | undefined, { block = 'nearest' }: { block?: ScrollLogicalPosition } = {}) {
  if (!target) return
  // Only a tap on a main button (`block: 'center'`) goes into a group: a card or a heading focused after an action keeps the focus itself.
  const inside = block !== 'center' || isField(target) ? null : (target.querySelector<HTMLElement>(`:is(${CHOSEN}):not([disabled])`) ?? target.querySelector<HTMLElement>(CONTROL))
  const to = inside ?? target
  if (!to.matches('a[href], button, input, select, textarea, [tabindex]')) to.setAttribute('tabindex', '-1')
  to.focus({ preventScroll: true })
  const behavior = block === 'center' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto'
  to.scrollIntoView?.(block === 'center' ? { block, behavior } : { block })
}
