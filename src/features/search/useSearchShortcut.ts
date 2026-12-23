import { useEffect } from 'react'
import { openModalCount } from '../../components/ui/Modal'

const typingIn = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || !!el.closest('input, textarea, select, [contenteditable="true"]'))

/** Ctrl or Cmd with K, or "/", opens search: not while typing in a field, and not with a sheet open. */
export function useSearchShortcut(open: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
      const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey
      if ((!combo && !slash) || e.defaultPrevented || typingIn(e.target) || openModalCount() > 0) return
      e.preventDefault()
      open()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])
}
