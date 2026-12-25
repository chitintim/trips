import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Toast, ToastProps } from './Toast'
import { TOAST_CONTAINER_CLASSES } from './toastLayout'
import { toastWords, toastDuration } from './toastWords'

export interface ToastOptions {
  type?: ToastProps['type']
  message: string
  description?: string
  duration?: number
  action?: ToastProps['action']
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

interface ToastEntry extends ToastOptions {
  id: string
}

/**
 * App-wide toast host. Mount once near the root (App.tsx). Any component
 * can call `useToast().showToast(...)` to surface a transient
 * success/error/warning/info message.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  // One on the screen at a time: the first of these. The second waits behind a message that stays until it is closed.
  const [toasts, setToasts] = useState<ToastEntry[]>([])

  const showToast = useCallback((options: ToastOptions) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`
    // Errors never show database or network wording: whatever a screen passed is turned into plain words here (toastWords).
    const words = toastWords(options)
    const entry = { ...options, ...words, id, duration: toastDuration(options) }
    // A new one replaces the old, so the same words again start their time afresh and never pile up. Two are not swept away by a passing one,
    // which waits for them: a message that stays until it is read (`duration: 0`, "Check what people owe"), and one that offers something to do
    // ("Undo", "Tell the group"), unless the new one is a failure.
    setToasts((prev) => {
      const shown = prev[0]
      const holds = !!shown && ((shown.duration === 0 && entry.duration !== 0) || (!!shown.action && !entry.action && entry.type !== 'error' && entry.type !== 'warning'))
      return holds ? [shown, entry] : [entry]
    })
  }, [])

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  // How much room the message takes, for a sheet to keep free under its title (Modal): a message must never lie over a button.
  const [stack, setStack] = useState<HTMLDivElement | null>(null)
  const shown = toasts.length > 0
  useLayoutEffect(() => {
    const style = document.documentElement.style
    if (!stack || !shown) return
    const measure = () => style.setProperty('--toast-room', `${Math.ceil(stack.getBoundingClientRect().height) + 16}px`)
    measure()
    // In the next frame: --toast-room resizes the sheet, which must not happen while the browser is still handing out sizes (it reports a
    // "ResizeObserver loop").
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    observer?.observe(stack)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      style.removeProperty('--toast-room')
    }
  }, [stack, shown, toasts])

  /** Whether the last thing the person used was the keyboard. */
  const keyboard = useRef(false)
  useEffect(() => {
    const key = () => (keyboard.current = true)
    const pointer = () => (keyboard.current = false)
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', pointer, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('pointerdown', pointer, true)
    }
  }, [])

  // A message at the foot of the page must not lie over the control that has the keyboard: then it goes to the top instead (index.css).
  // A sheet places its own (--sheet-head-bottom).
  useLayoutEffect(() => {
    if (!stack || !shown) return
    let frame = 0
    const covered = () => {
      const el = document.activeElement
      // For a keyboard only: nothing moves for a finger or a mouse. A sheet places its own messages.
      if (!keyboard.current || !(el instanceof HTMLElement) || el === document.body || stack.contains(el) || document.querySelector('[aria-modal="true"]')) return 0
      try {
        if (!el.matches(':focus-visible')) return 0
      } catch {
        return 0
      }
      const a = el.getBoundingClientRect()
      const b = stack.getBoundingClientRect()
      return a.right > b.left && a.left < b.right ? Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : 0
    }
    const place = (event?: Event) => {
      cancelAnimationFrame(frame)
      // Not while the person scrolls: the page is theirs then, and only the message moves.
      const mayScroll = event?.type !== 'scroll'
      frame = requestAnimationFrame(() => {
        stack.removeAttribute('data-raised')
        if (mayScroll && covered()) {
          const a = (document.activeElement as HTMLElement).getBoundingClientRect()
          const free = stack.getBoundingClientRect().top - 8
          if (a.height <= free) window.scrollBy?.(0, a.bottom - free)
        }
        const low = covered()
        if (!low) return
        stack.setAttribute('data-raised', '')
        // Too tall a control to clear either way: stay where it covers less.
        if (covered() >= low) stack.removeAttribute('data-raised')
      })
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => place())
    observer?.observe(stack)
    document.addEventListener('focusin', place)
    document.addEventListener('pointerdown', place, true)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      document.removeEventListener('focusin', place)
      document.removeEventListener('pointerdown', place, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      stack.removeAttribute('data-raised')
    }
  }, [stack, shown, toasts])

  const urgent = (t: ToastEntry) => t.type === 'error' || t.type === 'warning'
  const onScreen = toasts.slice(0, 1)
  const draw = (t: ToastEntry, inLiveRegion: boolean) => (
    <div key={t.id} className="pointer-events-auto">
      <Toast
        type={t.type}
        message={t.message}
        description={t.description}
        duration={t.duration}
        inLiveRegion={inLiveRegion}
        // An action is used once: the toast goes with the tap, so Undo cannot be tapped twice.
        action={t.action && { label: t.action.label, onClick: () => { dismiss(t.id); t.action?.onClick() } }}
        onClose={() => dismiss(t.id)}
      />
    </div>
  )

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {createPortal(
        <div ref={setStack} className={TOAST_CONTAINER_CLASSES}>
          {/* Errors announce themselves (role="alert"); everything else is read from one region that is always there. Never both. */}
          <div aria-live="polite" className="flex flex-col gap-2 empty:absolute">
            {onScreen.filter((t) => !urgent(t)).map((t) => draw(t, true))}
          </div>
          <div className="flex flex-col gap-2 empty:absolute">{onScreen.filter(urgent).map((t) => draw(t, false))}</div>
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider')
  }
  return ctx
}
