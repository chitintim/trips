import { HTMLAttributes, forwardRef, useEffect, useRef, useState } from 'react'
import { TOAST_ANIMATION_CLASSES } from './toastLayout'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../IconButton'

// ============================================================================
// TYPES
// ============================================================================

export interface ToastProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Toast type/variant
   */
  type?: 'success' | 'error' | 'warning' | 'info'

  /**
   * Toast message
   */
  message: string

  /**
   * Optional description/details
   */
  description?: string

  /**
   * Show close button
   */
  showCloseButton?: boolean

  /**
   * Callback when toast is dismissed
   */
  onClose?: () => void

  /**
   * Auto-dismiss after duration (milliseconds)
   */
  duration?: number

  /**
   * Optional inline action button (e.g. "Undo" — UX_REDESIGN.md Part 3
   * "Ambient AI" #2, the AI-autonomy auto-apply toast). Clicking it also
   * dismisses the toast, so an Undo or a View cannot be pressed twice.
   */
  action?: { label: string; onClick: () => void }

  /** The host is already a live region: the message takes no role of its own, so it is read once. */
  inLiveRegion?: boolean
}

const TONE: Record<NonNullable<ToastProps['type']>, { icon: IconName; ink: string }> = {
  success: { icon: 'done', ink: 'text-[var(--text-success)]' },
  error: { icon: 'error', ink: 'text-[var(--text-danger)]' },
  warning: { icon: 'warning', ink: 'text-[var(--text-warn)]' },
  info: { icon: 'info', ink: 'text-[var(--text-secondary)]' },
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Toast = forwardRef<HTMLDivElement, ToastProps>(
  (
    {
      type = 'info',
      message,
      description,
      showCloseButton = true,
      onClose,
      duration,
      action,
      inLiveRegion = false,
      className = '',
      ...props
    },
    ref
  ) => {
    // The timer belongs to this toast, not to the callback it was given: the host re-renders (and hands over a new onClose) whenever any
    // toast comes or goes, and a timer keyed on onClose was restarted each time, so an old toast could stay up for as long as new ones kept
    // arriving. Keep the latest onClose in a ref and start the timer once per toast.
    const onCloseRef = useRef(onClose)
    onCloseRef.current = onClose
    const hasClose = !!onClose
    // While something in it has the focus it stays: a person on their way to "Undo" with a keyboard is not beaten by a clock.
    const [held, setHeld] = useState(false)
    useEffect(() => {
      if (duration && hasClose && !held) {
        const timer = setTimeout(() => onCloseRef.current?.(), duration)
        return () => clearTimeout(timer)
      }
    }, [duration, hasClose, held])

    const tone = TONE[type]

    return (
      <div
        ref={ref}
        // Errors and warnings interrupt a screen reader; "saved" and "FYI" wait their turn.
        role={inLiveRegion ? undefined : type === 'error' || type === 'warning' ? 'alert' : 'status'}
        onFocus={() => setHeld(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false)
        }}
        className={`@container rounded-card bg-[var(--surface-sheet)] text-body text-[var(--text-primary)] shadow-float ${TOAST_ANIMATION_CLASSES} ${className}`.trim()}
        {...props}
      >
        {/* Room around the words is in px: it does not grow with the text. Where the words would be squeezed to a column (large text on a small
            phone) they take the whole width, under the icon and the cross. */}
        <div className="flex flex-wrap items-start gap-[12px] p-[16px]">
        <Icon name={tone.icon} className={tone.ink} />

        <div className="min-w-0 flex-1 break-words @max-[16em]:order-last @max-[16em]:basis-full">
          <p className="font-semibold">{message}</p>
          {description && <p className="text-[var(--text-secondary)]">{description}</p>}
          {action && (
            <button
              type="button"
              data-toast-action=""
              onClick={() => {
                action.onClick()
                onClose?.()
              }}
              className="-mb-2 mt-1 inline-flex min-h-11 min-w-11 items-center rounded-control font-semibold text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            >
              {action.label}
            </button>
          )}
        </div>

        {showCloseButton && onClose && <IconButton icon="close" label="Dismiss notification" onClick={onClose} className="-my-2 -mr-2 @max-[16em]:ml-auto" />}
        </div>
      </div>
    )
  }
)

Toast.displayName = 'Toast'
