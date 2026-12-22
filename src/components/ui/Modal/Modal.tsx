import { HTMLAttributes, ReactNode, forwardRef, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTopModal, registerModal } from './modalStack'
import { ClearSheetKey } from './SheetKeyScope'
import { useSheetKey } from './sheetKeyContext'
import { OfflineBanner } from '../../layout/OfflineBanner'

// ============================================================================
// TYPES
// ============================================================================

export interface ModalProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Whether the modal is open
   */
  isOpen: boolean

  /**
   * Callback when modal should close
   */
  onClose: () => void

  /**
   * Modal title
   */
  title?: string

  /**
   * Modal size (max-width at >=md breakpoint; full-width sheet on mobile
   * regardless of size)
   */
  size?: 'sm' | 'md' | 'lg' | 'xl'

  /**
   * Show close button (X)
   */
  showCloseButton?: boolean

  /**
   * Grey out the close button (X), for example while a save is in flight. Escape, Back, swipe and backdrop still call
   * `onClose`, so the caller must ignore it there too.
   */
  closeDisabled?: boolean

  /**
   * Close modal when clicking backdrop
   */
  closeOnBackdropClick?: boolean

  /**
   * Close modal when pressing Escape key (only the top-most sheet ever answers Escape)
   */
  closeOnEscape?: boolean

  /**
   * Optional name written to the address as `?sheet=<name>` while the sheet is open, so the link can be shared and the
   * sheet reopened after a refresh (the page decides which names it reopens). Every sheet, named or not, gets its own
   * history entry so Back closes it. Falls back to the nearest `SheetKeyScope`.
   */
  historyKey?: string

  /**
   * Action row pinned under the scrolling content (always visible, above the phone's keyboard and home bar).
   */
  footer?: ReactNode
}

// ============================================================================
// COMPONENT
// ============================================================================

// Desktop (md:) max-width per size. Mobile is always full-width (bottom sheet).
const sizeMaxWidthClass = {
  sm: 'md:max-w-md',
  md: 'md:max-w-lg',
  lg: 'md:max-w-2xl',
  xl: 'md:max-w-4xl',
}

/** Elements that can take focus inside a sheet (visible ones only are used). */
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** The chain of elements around the opener, so focus can go to the nearest one still on the page when the opener is gone. */
function ancestorChain(el: HTMLElement | null): HTMLElement[] {
  const chain: HTMLElement[] = []
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) chain.push(node)
  return chain
}

function restoreFocus(chain: HTMLElement[]) {
  const target = chain.find((el) => el.isConnected && !el.hasAttribute('inert') && !el.closest('[inert]'))
  if (target && target !== document.documentElement) {
    // A container that is not normally focusable still takes focus programmatically.
    if (target.tabIndex < 0 && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
    target.focus({ preventScroll: true })
    return
  }
  const main = document.querySelector<HTMLElement>('main')
  if (main) {
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1')
    main.focus({ preventScroll: true })
  }
}

/** How far the on-screen keyboard covers the bottom of the page (0 when there is none), so the action footer stays above it. */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    if (!active || !vv) return
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)))
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      setInset(0)
    }
  }, [active])
  return inset
}

/**
 * Modal renders as a full-width bottom sheet on mobile (slides up, rounded
 * top corners, drag-handle affordance) and a centered dialog on >=md
 * screens. Same prop API as v1's Modal so every existing call site keeps
 * working unchanged; v2 adds `historyKey` and `footer` (both optional).
 *
 * Shared behaviour (see modalStack.ts): stacked sheets each have their own
 * title id; only the top sheet answers Escape and Tab; the page scroll lock
 * lasts until the last sheet closes; everything behind the top sheet is
 * inert; Back closes the top sheet instead of leaving the page; focus goes to
 * the title on open and returns to the opener on close.
 */
export const Modal = forwardRef<HTMLDivElement, ModalProps>(
  (
    {
      isOpen,
      onClose,
      title,
      size = 'md',
      showCloseButton = true,
      closeDisabled = false,
      closeOnBackdropClick = true,
      closeOnEscape = true,
      historyKey,
      footer,
      children,
      className = '',
      ...props
    },
    forwardedRef
  ) => {
    const uid = useId()
    const titleId = `${uid}-title`
    const modalRef = useRef<HTMLDivElement | null>(null)
    const rootRef = useRef<HTMLDivElement | null>(null)
    const titleRef = useRef<HTMLHeadingElement | null>(null)
    const scopeKey = useSheetKey()
    const key = historyKey ?? scopeKey

    // Latest callbacks without re-running the effects below every render.
    const onCloseRef = useRef(onClose)
    const closeOnEscapeRef = useRef(closeOnEscape)
    useEffect(() => {
      onCloseRef.current = onClose
      closeOnEscapeRef.current = closeOnEscape
    })

    // Register in the shared stack: scroll lock, inert background, history entry.
    useEffect(() => {
      if (!isOpen) return
      return registerModal({
        id: uid,
        historyKey: key,
        requestClose: () => onCloseRef.current(),
        getRoot: () => rootRef.current,
      })
    }, [isOpen, uid, key])

    // Escape and Tab belong to the top sheet only.
    useEffect(() => {
      if (!isOpen) return
      const onKeyDown = (e: KeyboardEvent) => {
        if (!isTopModal(uid)) return
        if (e.key === 'Escape') {
          if (!closeOnEscapeRef.current || e.defaultPrevented) return
          e.stopPropagation()
          onCloseRef.current()
          return
        }
        if (e.key !== 'Tab' || !modalRef.current) return
        const focusable = Array.from(modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          (el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true'
        )
        if (focusable.length === 0) {
          e.preventDefault()
          modalRef.current.focus()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        const outside = !modalRef.current.contains(active)
        if (e.shiftKey && (active === first || active === modalRef.current || outside)) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (active === last || outside)) {
          e.preventDefault()
          first.focus()
        }
      }
      document.addEventListener('keydown', onKeyDown)
      return () => document.removeEventListener('keydown', onKeyDown)
    }, [isOpen, uid])

    // Focus: the title on open (unless a field inside already took focus), the opener (or the nearest element still on
    // the page, or the trip's <main>) on close. The cleanup also runs when the sheet unmounts while open.
    useEffect(() => {
      if (!isOpen) return
      const chain = ancestorChain(document.activeElement instanceof HTMLElement ? document.activeElement : null)
      const container = modalRef.current
      if (container && !container.contains(document.activeElement)) {
        const target = titleRef.current ?? container
        target.focus({ preventScroll: true })
      }
      return () => restoreFocus(chain)
    }, [isOpen])

    const keyboardInset = useKeyboardInset(isOpen)

    // Swipe down on the handle to close (80 px or more). The Close button stays for anyone who cannot drag.
    const dragStart = useRef<number | null>(null)
    const [dragY, setDragY] = useState(0)
    const onHandleDown = (e: React.PointerEvent<HTMLDivElement>) => {
      dragStart.current = e.clientY
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    const onHandleMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStart.current === null) return
      setDragY(Math.max(0, e.clientY - dragStart.current))
    }
    const onHandleUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStart.current === null) return
      const dy = e.clientY - dragStart.current
      dragStart.current = null
      setDragY(0)
      if (dy >= 80) onCloseRef.current()
    }

    const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (closeOnBackdropClick && e.target === e.currentTarget) {
        onClose()
      }
    }

    if (!isOpen) return null

    const content = (
      <div
        ref={rootRef}
        data-modal-root=""
        className="fixed inset-x-0 top-0 z-modal overflow-y-auto bg-[var(--surface-overlay)] backdrop-blur-[2px] animate-[fable-fade-in_0.15s_ease-out]"
        style={{ bottom: keyboardInset }}
        onClick={handleBackdropClick}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
      >
        {/* Mobile: bottom sheet, full width, anchored to bottom */}
        {/* Desktop (md:): centered dialog */}
        <div className="flex min-h-full items-end justify-center md:items-center md:p-4">
          <div
            ref={(node) => {
              modalRef.current = node
              if (typeof forwardedRef === 'function') {
                forwardedRef(node)
              } else if (forwardedRef) {
                (forwardedRef as React.MutableRefObject<HTMLDivElement | null>).current = node
              }
            }}
            className={`
              relative w-full bg-[var(--surface-raised)] text-[var(--text-primary)]
              rounded-t-[var(--radius-xl)] md:rounded-[var(--radius-lg)]
              shadow-xl
              max-h-[92dvh] md:max-h-[90dvh]
              flex flex-col
              ${footer ? '' : 'pb-safe'}
              ${sizeMaxWidthClass[size]}
              animate-[fable-sheet-up_var(--duration-base)_var(--ease-spring)] md:animate-[fable-scale-in_var(--duration-fast)_var(--ease-spring)]
              ${className}
            `.trim().replace(/\s+/g, ' ')}
            tabIndex={-1}
            style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
            {...props}
          >
            <div
              className="md:hidden touch-none shrink-0 cursor-grab pt-2 pb-1"
              onPointerDown={onHandleDown}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={() => {
                dragStart.current = null
                setDragY(0)
              }}
              aria-hidden="true"
            >
              <div className="mx-auto h-1.5 w-10 rounded-full bg-[var(--border-default)]" />
            </div>

            {(title || showCloseButton) && (
              <div className="flex items-center justify-between px-5 sm:px-6 py-2 border-b border-[var(--border-subtle)] shrink-0">
                {title && (
                  <h2
                    id={titleId}
                    ref={titleRef}
                    tabIndex={-1}
                    className="text-lg font-semibold text-[var(--text-primary)] outline-none"
                  >
                    {title}
                  </h2>
                )}

                {showCloseButton && (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={closeDisabled}
                    className="disabled:opacity-40 disabled:cursor-not-allowed ml-auto -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-sunken)] transition-colors"
                    aria-label="Close"
                  >
                    <svg
                      className="w-5 h-5"
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M6 18L18 6M6 6l12 12"
                      />
                    </svg>
                  </button>
                )}
              </div>
            )}

            {/* The page's banner is behind the sheet and inert, so the sheet says it too: offline, sign-in ended ("Sign in again"), still trying. */}
            <div className="shrink-0">
              <OfflineBanner />
            </div>

            <div className="px-5 sm:px-6 py-5 sm:py-6 overflow-y-auto flex-1 min-h-0 scroll-pt-4">
              <ClearSheetKey>{children}</ClearSheetKey>
            </div>

            {footer && (
              <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-raised)] px-5 sm:px-6 py-3 pb-safe">
                {footer}
              </div>
            )}
          </div>
        </div>
      </div>
    )

    return createPortal(content, document.body)
  }
)

Modal.displayName = 'Modal'
