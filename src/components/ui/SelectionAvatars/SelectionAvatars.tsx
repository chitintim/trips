import { deviceZone, formatDate, todayInZone } from '../../../lib/time'
import { HTMLAttributes, useState, useRef, useEffect } from 'react'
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
  const [popoverPosition, setPopoverPosition] = useState<'center' | 'left' | 'right'>('center')
  const [buttonRect, setButtonRect] = useState<DOMRect | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLDivElement>(null)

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

  // Calculate popover position to avoid going off-screen
  useEffect(() => {
    if (showPopover && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      setButtonRect(rect)

      const viewportWidth = window.innerWidth
      const popoverWidth = 288 // w-72 = 18rem = 288px

      // Check if there's enough space on the left and right
      const spaceOnLeft = rect.left
      const spaceOnRight = viewportWidth - rect.right

      if (spaceOnLeft < popoverWidth / 2 && spaceOnRight >= popoverWidth) {
        setPopoverPosition('left')
      } else if (spaceOnRight < popoverWidth / 2 && spaceOnLeft >= popoverWidth) {
        setPopoverPosition('right')
      } else {
        setPopoverPosition('center')
      }
    }
  }, [showPopover])

  // Close popover when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      if (
        showPopover &&
        popoverRef.current &&
        buttonRef.current &&
        !popoverRef.current.contains(event.target as Node) &&
        !buttonRef.current.contains(event.target as Node)
      ) {
        setShowPopover(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside as EventListener)
    document.addEventListener('touchstart', handleClickOutside as EventListener)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside as EventListener)
      document.removeEventListener('touchstart', handleClickOutside as EventListener)
    }
  }, [showPopover])

  // Format timestamp
  const formatTimestamp = (timestamp?: string) => {
    if (!timestamp) return 'Unknown'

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

  // Calculate popover styles based on button position
  const getPopoverStyles = () => {
    if (!buttonRect) return {}

    const top = buttonRect.bottom + 8 // 8px gap (mt-2)
    let left = buttonRect.left
    let transform = ''

    if (popoverPosition === 'center') {
      left = buttonRect.left + buttonRect.width / 2
      transform = 'translateX(-50%)'
    } else if (popoverPosition === 'right') {
      left = buttonRect.right - 288 // w-72 = 288px
    }

    return {
      position: 'fixed' as const,
      top: `${top}px`,
      left: `${left}px`,
      transform,
    }
  }

  return (
    <div className={`flex items-center gap-2 ${className}`} {...props}>
      {/* Avatar List - Clickable */}
      <div
        ref={buttonRef}
        className="flex items-center -space-x-2 cursor-pointer hover:opacity-80 transition-opacity"
        onClick={() => setShowPopover(!showPopover)}
        role="button"
        aria-label="View all selections"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setShowPopover(!showPopover)
          }
        }}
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
      </div>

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
          className="z-popover w-72 bg-[var(--surface-raised)] rounded-lg shadow-xl border border-[var(--border-subtle)] max-h-96 overflow-y-auto"
          style={getPopoverStyles()}
        >
          {/* Header */}
          <div className="sticky top-0 bg-[var(--surface-raised)] border-b border-[var(--border-subtle)] px-4 py-3 flex items-center justify-between rounded-t-lg">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Who {entityLabel} ({selections.length})
            </h3>
            <button
              onClick={() => setShowPopover(false)}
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
                      <div className="text-xs text-[var(--text-muted)]">
                        {formatTimestamp(selection.selected_at)}
                      </div>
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
