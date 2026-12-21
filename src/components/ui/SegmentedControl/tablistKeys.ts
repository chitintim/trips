import type { KeyboardEvent } from 'react'

/**
 * Arrow-key navigation for a role="tablist" (WAI-ARIA tabs, automatic
 * activation): Left/Right (Up/Down) move to the previous/next enabled tab
 * and wrap, Home/End jump to the ends. The tab is focused and clicked, so the
 * owner's onChange runs exactly as for a tap.
 */
export function onTablistKeyDown(e: KeyboardEvent<HTMLElement>): void {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const tabs = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]:not([disabled])')
  )
  if (tabs.length === 0) return
  const current = tabs.indexOf(document.activeElement as HTMLElement)
  let next: number
  if (e.key === 'Home') next = 0
  else if (e.key === 'End') next = tabs.length - 1
  else {
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
    next = current < 0 ? 0 : (current + step + tabs.length) % tabs.length
  }
  e.preventDefault()
  tabs[next].focus()
  tabs[next].click()
}
