import { deviceZone, formatDate, todayInZone } from '../../../lib/time'
import { HTMLAttributes, useState, useRef, useEffect, useLayoutEffect, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { UserAvatar, type AvatarProps } from '../Avatar'

// ============================================================================
// TYPES
// ============================================================================

export interface SelectionAvatarsProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Array of selections with user data
   */
  selections: Array<{
    id: string
    selected_at?: string
    user?: {
      full_name?: string
      email?: string
      avatar_url?: string | null
      avatar_data?: {
        emoji: string
        bgColor: string
      }
    }
  }>

  /**
   * Maximum number of avatars to show before overflow
   * @default 3
   */
  maxAvatars?: number

  /**
   * Avatar size
   * @default 'md'
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Show labels with names
   * @default false
   */
  showLabels?: boolean

  /**
   * Noun phrase describing what selecting means in this context, used in
   * the popover header as "Who {entityLabel} (n)" -- e.g. "completed this"
   * for a completions list vs. the default "selected this".
   * @default 'selected this'
   */
  entityLabel?: string
}

// ============================================================================
// COMPONENT
// ============================================================================

const POPOVER_WIDTH = 288
const POPOVER_MAX_HEIGHT = 384
/** Gap kept from the screen edges and from the trigger. */
const EDGE = 8

// `UserAvatar` (via `Avatar`'s `sizeStyles`) already owns the canonical w/h/
// text-size classes per size token, defaulting to 'md' (w-10 h-10) when no
// `size` prop is given. This component used to override that default purely
// via `className` (e.g. appending `w-6 h-6` after `w-10 h-10`), but Tailwind
// resolves same-specificity utility conflicts by generated-stylesheet order,
// not className string order -- so the "md" default silently won every time
// and the `size` prop below had no visible effect (every stack rendered at
// 40px regardless of sm/md/lg). Passing an explicit mapped `size` prop
// instead makes `UserAvatar` apply the right classes itself, which also
// keeps inner content (icon %, emoji em-sizing) correctly proportioned
// since that scaling is relative to the size token, not just the circle's
// className.
//
// Mapped one token below Avatar's own scale so existing call sites (e.g.
// the Actions sheet) that already use SelectionAvatars size="sm" next to a
// single UserAvatar size="xs" line up at the same 24px circle.
const AVATAR_SIZE_MAP: Record<'sm' | 'md' | 'lg', AvatarProps['size']> = {
  sm: 'xs',
  md: 'sm',
  lg: 'md',
}

export function SelectionAvatars({
  selections,
  maxAvatars = 3,
  size = 'md',
  showLabels = false,
  entityLabel = 'selected this',
  className = '',
  ...props
}: SelectionAvatarsProps) {
  const [showPopover, setShowPopover] = useState(false)
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' })
  const popoverRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)

  const visibleSelections = selections.slice(0, maxAvatars)
  const overflowCount = Math.max(0, selections.length - maxAvatars)

  // Sizing for the pieces that are NOT `UserAvatar` (the overflow "+N"
  // badge is a plain div, and labels are plain text) -- these apply their
  // own classes directly, so no cascade conflict, no need to route through
  // a component default.
  const sizeClasses = {
    sm: {
      overflow: 'w-6 h-6 text-xs',
      label: 'text-xs',
    },
    md: {
      overflow: 'w-8 h-8 text-xs',
      label: 'text-sm',
    },
    lg: {
      overflow: 'w-10 h-10 text-sm',
      label: 'text-base',
    },
  }

  const classes = sizeClasses[size]
  const avatarSize = AVATAR_SIZE_MAP[size]

  // Keep the pop-up wholly on screen: centred on the trigger, then pushed in from either edge; above it when there is more room there.
  useLayoutEffect(() => {
    if (!showPopover) return
    const place = () => {
      const button = buttonRef.current
      const popover = popoverRef.current
      if (!button || !popover) return
      const rect = button.getBoundingClientRect()
      const viewportWidth = document.documentElement.clientWidth || window.innerWidth
      const viewportHeight = window.innerHeight
      const width = Math.min(POPOVER_WIDTH, viewportWidth - 2 * EDGE)
      const left = Math.max(EDGE, Math.min(rect.left + rect.width / 2 - width / 2, viewportWidth - width - EDGE))
      const below = viewportHeight - rect.bottom - 2 * EDGE
      const above = rect.top - 2 * EDGE
      const flip = below < Math.min(popover.scrollHeight, POPOVER_MAX_HEIGHT) && above > below
      setPopoverStyle({
        position: 'fixed',
        left,
        width,
        maxHeight: Math.min(POPOVER_MAX_HEIGHT, Math.max(flip ? above : below, 0)),
        ...(flip ? { bottom: viewportHeight - rect.top + EDGE } : { top: rect.bottom + EDGE }),
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [showPopover])

  // The pop-up is at the end of the page, out of Tab's reach: focus moves to its Close button once it is placed.
  const placed = showPopover && popoverStyle.visibility !== 'hidden'
  useEffect(() => {
    if (placed) closeRef.current?.focus({ preventScroll: true })
  }, [placed])

  const closeAndReturn = () => {
    setShowPopover(false)
    buttonRef.current?.focus({ preventScroll: true })
  }

  // Close on a tap outside, or on Escape. Escape is taken in the capture phase so it closes this and not the sheet underneath.
  useEffect(() => {
    if (!showPopover) return
    const onPointerDown = (event: Event) => {
      const target = event.target as Node
      if (!popoverRef.current?.contains(target) && !buttonRef.current?.contains(target)) setShowPopover(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // Close is the only thing to Tab to, so Tab leaves the pop-up the same way Escape does.
      if (event.key !== 'Escape' && event.key !== 'Tab') return
      event.preventDefault()
      event.stopPropagation()
      setShowPopover(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [showPopover])

  // Format timestamp
  const formatTimestamp = (timestamp?: string) => {
    if (!timestamp) return null

    const date = new Date(timestamp)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    const diffMinutes = Math.floor(diffMs / (1000 * 60))

    if (diffMinutes < 1) return 'Just now'
    if (diffMinutes < 60) return `${diffMinutes} minute${diffMinutes > 1 ? 's' : ''} ago`
    if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`
    if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`

    return formatDate(todayInZone(date, deviceZone()))
  }

  // Sort selections by most recent first
  const sortedSelections = [...selections].sort((a, b) => {
    const dateA = a.selected_at ? new Date(a.selected_at).getTime() : 0
    const dateB = b.selected_at ? new Date(b.selected_at).getTime() : 0
    return dateB - dateA
  })

  if (selections.length === 0) {
    return null
  }

  return (
    <div className={`flex items-center gap-2 ${className}`} {...props}>
      {/* Avatar list: the button that opens the pop-up (44px target; the negative margin keeps the row's height). */}
      <button
        ref={buttonRef}
        type="button"
        className="-my-2 inline-flex min-h-11 min-w-11 items-center justify-center -space-x-2 cursor-pointer hover:opacity-80 transition-opacity"
        onClick={() => setShowPopover((open) => !open)}
        aria-label="View all selections"
        aria-expanded={showPopover}
      >
        {visibleSelections.map((selection) => {
          const user = selection.user
          const displayName = user?.full_name || user?.email || 'Unknown'

          return (
            <UserAvatar
              key={selection.id}
              avatarData={user}
              alt={displayName}
              size={avatarSize}
              className="ring-2 ring-white"
              title={displayName}
            />
          )
        })}

        {/* Overflow Badge */}
        {overflowCount > 0 && (
          <div
            className={`${classes.overflow} rounded-full flex items-center justify-center bg-[var(--surface-sunken)] text-[var(--text-secondary)] font-medium ring-2 ring-white`}
            title={`+${overflowCount} more ${overflowCount === 1 ? 'person' : 'people'}`}
          >
            +{overflowCount}
          </div>
        )}
      </button>

      {/* Optional Labels */}
      {showLabels && (
        <div className={`${classes.label} text-[var(--text-secondary)]`}>
          {visibleSelections.length === 1 && selections.length === 1 ? (
            <span>{visibleSelections[0].user?.full_name || visibleSelections[0].user?.email}</span>
          ) : (
            <span>
              {selections.length} {selections.length === 1 ? 'person' : 'people'}
            </span>
          )}
        </div>
      )}

      {/* Popover - rendered via portal to avoid z-index issues */}
      {showPopover && createPortal(
        <div
          ref={popoverRef}
          data-selection-popover
          className="z-popover bg-[var(--surface-raised)] rounded-lg shadow-xl border border-[var(--border-subtle)] overflow-y-auto"
          style={popoverStyle}
        >
          {/* Header */}
          <div className="sticky top-0 bg-[var(--surface-raised)] border-b border-[var(--border-subtle)] px-4 py-3 flex items-center justify-between rounded-t-lg">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Who {entityLabel} ({selections.length})
            </h3>
            <button
              ref={closeRef}
              type="button"
              onClick={closeAndReturn}
              className="text-[var(--text-muted)] hover:text-[var(--text-secondary)] transition-colors p-1"
              aria-label="Close"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* List */}
          <div className="py-2">
            {sortedSelections.map((selection) => {
              const user = selection.user
              const displayName = user?.full_name || user?.email || 'Unknown'

              return (
                <div
                  key={selection.id}
                  className="px-4 py-3 hover:bg-[var(--surface-sunken)] transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <UserAvatar avatarData={user} alt={displayName} size="md" className="flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {displayName}
                      </div>
                      {selection.selected_at && (
                        <div className="text-xs text-[var(--text-muted)]">
                          {formatTimestamp(selection.selected_at)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

SelectionAvatars.displayName = 'SelectionAvatars'
