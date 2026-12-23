import { useEffect } from 'react'
import { preloadExpenseEditor } from '../../expenses/editor/LazyExpenseEditor'

export const PRELOAD_AFTER_MS = 2_000

/** An "Add expense" button, wherever it is drawn (Today, Money, the feed). */
function isAddExpense(target: EventTarget | null): boolean {
  const button = target instanceof Element ? target.closest('button, a') : null
  return !!button && /^\s*Add expense/.test(button.getAttribute('aria-label') ?? button.textContent ?? '')
}

/** The expense form is fetched once the page has been idle for a moment, and at once on the first touch or focus of an "Add expense" button. */
export function usePreloadExpenseForm(): void {
  useEffect(() => {
    let idle: number | undefined
    const timer = setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(() => void preloadExpenseEditor())
      else void preloadExpenseEditor()
    }, PRELOAD_AFTER_MS)
    const reached = (e: Event) => {
      if (isAddExpense(e.target)) void preloadExpenseEditor()
    }
    document.addEventListener('pointerdown', reached, true)
    document.addEventListener('focusin', reached, true)
    return () => {
      clearTimeout(timer)
      if (idle !== undefined) window.cancelIdleCallback(idle)
      document.removeEventListener('pointerdown', reached, true)
      document.removeEventListener('focusin', reached, true)
    }
  }, [])
}
