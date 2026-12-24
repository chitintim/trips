import { HTMLAttributes, ReactNode, forwardRef, useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTopModal, registerModal } from './modalStack'
import { ClearSheetKey } from './SheetKeyScope'
import { SheetFooterContext } from './sheetFooterContext'
import { Icon } from '../Icon'
import { useSheetKey } from './sheetKeyContext'
import { useElementHeight, useWindowHeight } from '../../../lib/useElementHeight'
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

  /** Only for the stand-in drawn while a sheet's code is fetched (see modalStack.ts). */
  placeholder?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

// Desktop (md:) max-width per size. Mobile is always full-width (bottom sheet).
/**
 * The room a message needs under the top sheet's title (index.css places the toasts at --sheet-head-bottom). Read from layout, not from the
 * picture, so the sheet's slide in does not count.
 */
function placeToasts() {
  const root = Array.from(document.querySelectorAll<HTMLElement>('[data-modal-root]')).pop()
  const panel = root?.querySelector<HTMLElement>('[data-sheet-panel]')
  const banner = panel?.querySelector<HTMLElement>('[data-sheet-banner]')
  if (!root || !panel || !banner) {
    document.documentElement.style.removeProperty('--sheet-head-bottom')
    return
  }
  // Not less the overlay's own scroll: while a sheet slides in the overlay can scroll for a moment, and the toast would be put off the screen.
  document.documentElement.style.setProperty('--sheet-head-bottom', `${panel.offsetTop + banner.offsetTop + banner.offsetHeight}px`)
}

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
  // A message that has gone, or is about to, is no place to return to.
  const target = chain.find((el) => el.isConnected && !el.hasAttribute('inert') && !el.closest('[inert], .toast-stack'))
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
      placeholder,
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
        placeholder,
        requestClose: () => onCloseRef.current(),
        getRoot: () => rootRef.current,
      })
    }, [isOpen, uid, key, placeholder])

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
        const inSheet = Array.from(modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
          // What cannot be seen cannot take the focus: counted, it would let Tab walk out of the sheet.
          (el) => el.tabIndex >= 0 && !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true' && (el.checkVisibility?.() ?? true)
        )
        // A message's "Undo" sits outside the sheet and is still part of the round: otherwise a keyboard could never reach it.
        const actions = Array.from(document.querySelectorAll<HTMLElement>('.toast-stack [data-toast-action]')).filter((el) => !el.closest('[inert]'))
        const round = [...inSheet, ...actions]
        if (round.length === 0) {
          e.preventDefault()
          modalRef.current.focus()
          return
        }
        const active = document.activeElement
        const at = round.indexOf(active as HTMLElement)
        const step = e.shiftKey ? -1 : 1
        // Inside the sheet the browser does the walking; only its ends, and the messages, are ours. An end is where nothing in the sheet lies beyond.
        const beyond = e.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING
        const inside = !!active && modalRef.current.contains(active)
        if (inside && active !== modalRef.current && inSheet.some((el) => el !== active && active!.compareDocumentPosition(el) & beyond)) return
        if (inside && active === modalRef.current && !e.shiftKey) return
        e.preventDefault()
        const next = at < 0 ? (e.shiftKey ? round.length - 1 : 0) : (at + step + round.length) % round.length
        round[next].focus()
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

    // Another step with another title: where the control that led there went with the old step, the focus is on the new title, which says it.
    const shownTitle = useRef(title)
    useEffect(() => {
      if (shownTitle.current === title) return
      shownTitle.current = title
      const panel = modalRef.current
      if (!isOpen || !panel || !isTopModal(uid)) return
      const active = document.activeElement
      if (active && active !== panel && panel.contains(active) && !active.matches('[data-sheet-body]')) return
      titleRef.current?.focus({ preventScroll: true })
    }, [title, isOpen, uid])

    const keyboardInset = useKeyboardInset(isOpen)

    // A SheetForm inside draws its button in the footer; the footer's line and padding appear while something is in it.
    const [footerNode, setFooterNode] = useState<HTMLDivElement | null>(null)
    const [claims, setClaims] = useState(0)
    const claim = useCallback(() => {
      setClaims((n) => n + 1)
      return () => setClaims((n) => n - 1)
    }, [])
    const sheetFooter = useMemo(() => ({ node: footerNode, claim }), [footerNode, claim])
    const hasFooter = !!footer || claims > 0

    // Large text (review 142, 4.1): the title, the banner and the foot are pinned only while, added up, they take at most half the window. With
    // the text enlarged, what scrolls between them must keep half the window too, and the panel is at most 92% of it: they may take 42% (the
    // handle's 16px counted). Past that the whole sheet scrolls, title first, buttons last.
    const [headRef, headHeight] = useElementHeight()
    const [bannerRef, bannerHeight] = useElementHeight()
    const [footRef, footHeight] = useElementHeight()
    const [panelRef, panelHeight] = useElementHeight()
    const windowHeight = useWindowHeight()
    // Read after the drawing, never during it: asking for a style in the middle of a change of content makes WebKit lay the half-changed sheet
    // out and lose its scroll place. A change of text size changes the heights above, so they are what it is read again for.
    const [enlarged, setEnlarged] = useState(false)
    useEffect(() => {
      if (isOpen) setEnlarged(parseFloat(getComputedStyle(document.documentElement).fontSize) >= 20)
    }, [isOpen, headHeight, footHeight, windowHeight])
    const unpinned = headHeight + bannerHeight + footHeight + (enlarged ? 16 : 0) > windowHeight * (enlarged ? 0.42 : 0.5)

    // One function for the life of the sheet: a new one on every drawing would report the panel gone and back each time.
    const setPanel = useCallback(
      (node: HTMLDivElement | null) => {
        modalRef.current = node
        panelRef(node)
        if (typeof forwardedRef === 'function') forwardedRef(node)
        else if (forwardedRef) (forwardedRef as React.MutableRefObject<HTMLDivElement | null>).current = node
      },
      [forwardedRef, panelRef]
    )

    useLayoutEffect(() => {
      if (!isOpen) return
      placeToasts()
      return () => queueMicrotask(placeToasts)
    }, [isOpen, headHeight, bannerHeight, panelHeight, windowHeight, unpinned])

    // Every sheet opens at its top, also when it changes to another step; and once scrolled, a line marks the edge under the title.
    const [body, setBody] = useState<HTMLDivElement | null>(null)
    const [scrolled, setScrolled] = useState(false)
    useLayoutEffect(() => {
      if (!body) return
      const top = () => {
        body.scrollTop = 0
        setScrolled(false)
      }
      top()
      if (typeof MutationObserver === 'undefined') return
      // Another step: what the sheet holds is taken out and something else put in its place.
      const observer = new MutationObserver((changes) => {
        if (changes.some((c) => c.addedNodes.length > 0) && changes.some((c) => c.removedNodes.length > 0)) top()
      })
      observer.observe(body, { childList: true })
      return () => observer.disconnect()
    }, [body, title])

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
        data-unpinned={unpinned ? '' : undefined}
        className="fixed inset-x-0 top-0 z-modal overflow-y-auto bg-[var(--surface-overlay)] animate-[fable-fade-in_0.15s_ease-out]"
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
            ref={setPanel}
            className={`
              relative w-full bg-[var(--surface-sheet)] text-[var(--text-primary)] [--surface-raised:var(--surface-sheet)]
              rounded-t-sheet md:rounded-sheet
              shadow-float
              max-h-[92dvh] md:max-h-[90dvh]
              flex flex-col
              ${unpinned ? 'overflow-y-auto scroll-pt-4' : ''}
              ${sizeMaxWidthClass[size]}
              animate-[fable-sheet-up_var(--duration-base)_var(--ease-spring)] md:animate-[fable-scale-in_var(--duration-base)_var(--ease-spring)]
              ${className}
            `.trim().replace(/\s+/g, ' ')}
            tabIndex={-1}
            data-sheet-panel=""
            style={{
              ...(dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : {}),
              // Large text: the room for a message is taken off the sheet's height, above it.
              ...(unpinned ? { maxHeight: 'calc(92dvh - var(--toast-room, 0px))' } : {}),
            }}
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
              <div className="mx-auto h-1 w-[40px] rounded-full bg-[var(--border-default)]" />
            </div>

            {(title || showCloseButton) && (
              <div ref={headRef} data-sheet-header="" className="flex shrink-0 items-center gap-2 pt-2 pb-2 pl-[20px] pr-2">
                {title && (
                  <h2 id={titleId} ref={titleRef} tabIndex={-1} className="min-w-0 flex-1 break-words text-heading text-[var(--text-primary)] outline-none">
                    {title}
                  </h2>
                )}

                {showCloseButton && (
                  <button
                    type="button"
                    onClick={onClose}
                    disabled={closeDisabled}
                    className="ml-auto inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-[var(--text-secondary)] hover:bg-[var(--surface-sunken)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:bg-[var(--surface-sunken)]"
                    aria-label="Close"
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            )}

            {/* The page's banner is behind the sheet and inert, so the sheet says it too: offline, sign-in ended ("Sign in again"), still trying. */}
            <div
              ref={bannerRef}
              data-sheet-banner=""
              className={`relative shrink-0 ${scrolled && !unpinned ? 'after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:z-10 after:h-px after:bg-[var(--border-subtle)]' : ''}`}
              data-scrolled={scrolled && !unpinned ? '' : undefined}
            >
              <OfflineBanner keepRegion inSheet />
            </div>
            {/* Where a message lies while the sheet is open: nothing to tap is ever under it. */}
            {!unpinned && <div data-toast-room="" aria-hidden="true" className="h-[var(--toast-room,0px)] shrink-0" />}

            <div
              ref={setBody}
              data-sheet-body=""
              onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
              className={`${unpinned ? 'shrink-0' : 'min-h-0 flex-1 overflow-y-auto'} scroll-pt-4 px-[20px] pt-2 ${hasFooter ? 'pb-[20px]' : 'pb-[calc(env(safe-area-inset-bottom)+20px)]'}`}>
              <SheetFooterContext.Provider value={sheetFooter}>
                <ClearSheetKey>{children}</ClearSheetKey>
              </SheetFooterContext.Provider>
            </div>

            {/* Pinned under the scrolling body: what was passed as `footer`, then a SheetForm's button. */}
            <div
              ref={footRef}
              data-sheet-footer=""
              hidden={!hasFooter}
              className={hasFooter ? 'shrink-0 space-y-3 border-t border-[var(--border-subtle)] px-[20px] pt-3 pb-[max(env(safe-area-inset-bottom),16px)]' : undefined}
            >
              {footer}
              <div ref={setFooterNode} className="empty:hidden" />
            </div>
          </div>
        </div>
      </div>
    )

    return createPortal(content, document.body)
  }
)

Modal.displayName = 'Modal'
