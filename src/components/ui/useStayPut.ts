/**
 * For controls that are swapped for others where they stand ("Start again" for "Keep" and "Replace", a receipt for the row that attaches one, a
 * step button that can go no further): when the one that had the focus goes, or is switched off, and the focus falls to the page, it moves to the
 * first button still in the nearest `[data-stay]` around it. Where that part has none, `data-stay="self"` takes the focus itself. Put the ref on
 * anything that holds such parts and is not itself replaced.
 */
import { useCallback, useRef } from 'react'

export function useStayPut() {
  const cleanup = useRef<(() => void) | null>(null)
  return useCallback((root: HTMLElement | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!root) return
    let last: HTMLElement | null = null
    let part: HTMLElement | null = null
    const remember = (e: Event) => {
      if (!(e.target instanceof HTMLElement)) return
      last = e.target
      part = e.target.closest<HTMLElement>('[data-stay]')
    }
    // A tap elsewhere is the person moving on.
    const forget = () => {
      last = null
    }
    const check = () => {
      if (!last || (last.isConnected && !(last as HTMLButtonElement).disabled) || !part?.isConnected || root.closest('[inert]')) return
      const active = document.activeElement
      if (active && active !== document.body && active !== last) return
      const to = part.querySelector<HTMLElement>('button:not([disabled]), [role="button"]') ?? (part.dataset.stay === 'self' ? part : null)
      if (!to) return
      if (to === part && !to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1')
      last = to
      to.focus({ preventScroll: true })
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
