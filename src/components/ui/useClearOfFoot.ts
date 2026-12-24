import { useEffect } from 'react'

/**
 * While a foot is pinned over the bottom of the window, what takes the keyboard is scrolled to above it: the root's scroll padding is the foot's
 * height, and a control the browser would leave half under it is brought up. Pass null while the foot is not pinned.
 */
export function useClearOfFoot(foot: HTMLElement | null, height: number) {
  useEffect(() => {
    if (!foot || !height) return
    const root = document.documentElement
    root.style.scrollPaddingBottom = `${Math.ceil(height) + 8}px`
    // The browser leaves where it is a control that is partly in view, even one half under the foot.
    const lift = (e: FocusEvent) => {
      const el = e.target
      if (!(el instanceof HTMLElement) || foot.contains(el) || el.closest('[role="dialog"]')) return
      // A foot that only sticks on a phone is not over anything on a wider screen.
      if (!/fixed|sticky/.test(getComputedStyle(foot).position)) return
      if (el.getBoundingClientRect().bottom > foot.getBoundingClientRect().top && el.matches(':focus-visible')) el.scrollIntoView?.({ block: 'nearest' })
    }
    document.addEventListener('focusin', lift)
    return () => {
      document.removeEventListener('focusin', lift)
      root.style.scrollPaddingBottom = ''
    }
  }, [foot, height])
}
