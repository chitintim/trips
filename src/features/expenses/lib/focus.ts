/** Where the keyboard goes when the thing just used is gone or was off for a moment (never left on the page's `body`). */
import { useCallback, useRef } from 'react'

export function focusOn(el: HTMLElement | null | undefined): void {
  if (!el) return
  if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
  el.focus({ preventScroll: true })
  // Moved somewhere nobody can see is as good as lost: where the whole of it is off the screen, it is brought to the middle.
  const box = el.getBoundingClientRect()
  if (box.height > 0 && (box.bottom <= 0 || box.top >= window.innerHeight)) el.scrollIntoView({ block: 'center', behavior: 'auto' })
}

/** How a scroll the app makes itself moves: not at all for somebody who asked for less motion. */
export const scrollBehaviour = (): ScrollBehavior => (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

/**
 * A ref for a part of the screen: when the control the person last used there is switched off and on again (saving), or goes away (saved, refused,
 * replaced), and the focus has fallen to the page, it goes back to that control, or else to the first `[data-focus-next]` in the part.
 */
export function useHoldFocus() {
  const cleanup = useRef<(() => void) | null>(null)
  return useCallback((root: HTMLElement | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!root) return
    let last: HTMLElement | null = null
    const remember = (e: Event) => {
      if (e.target instanceof HTMLElement) last = e.target
    }
    // A tap elsewhere is the person moving on.
    const forget = () => {
      last = null
    }
    const check = () => {
      if (!last || (document.activeElement && document.activeElement !== document.body) || root.closest('[inert]')) return
      if (last.isConnected) {
        if (!(last as HTMLButtonElement).disabled) focusOn(last)
        return
      }
      const next = root.querySelector<HTMLElement>('[data-focus-next]')
      if (next) focusOn((last = next))
    }
    document.addEventListener('pointerdown', forget, true)
    root.addEventListener('focusin', remember)
    const watcher = new MutationObserver(check)
    watcher.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    cleanup.current = () => {
      watcher.disconnect()
      root.removeEventListener('focusin', remember)
      document.removeEventListener('pointerdown', forget, true)
    }
  }, [])
}
