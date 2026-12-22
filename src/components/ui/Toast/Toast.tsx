import { HTMLAttributes, forwardRef, useEffect, useRef } from 'react'
import { TOAST_ANIMATION_CLASSES } from './toastLayout'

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
    useEffect(() => {
      if (duration && hasClose) {
        const timer = setTimeout(() => onCloseRef.current?.(), duration)
        return () => clearTimeout(timer)
      }
    }, [duration, hasClose])

    const typeStyles = {
      success: {
        bg: 'bg-[var(--surface-success-soft)] dark:bg-success-900',
        border: 'border-success-500',
        text: 'text-success-800 dark:text-success-100',
        icon: (
          <svg className="w-5 h-5 text-success-600 dark:text-success-300" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      error: {
        bg: 'bg-[var(--surface-danger-soft)] dark:bg-danger-900',
        border: 'border-danger-500',
        text: 'text-danger-800 dark:text-danger-100',
        icon: (
          <svg className="w-5 h-5 text-danger-600 dark:text-danger-300" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 9.75l4.5 4.5m0-4.5l-4.5 4.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      warning: {
        bg: 'bg-[var(--surface-warn-soft)] dark:bg-warn-900',
        border: 'border-warn-500',
        text: 'text-warn-800 dark:text-warn-100',
        icon: (
          <svg className="w-5 h-5 text-warn-600 dark:text-warn-300" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
          </svg>
        ),
      },
      info: {
        bg: 'bg-[var(--surface-accent-soft)] dark:bg-accent-950',
        border: 'border-accent-500',
        text: 'text-accent-800 dark:text-accent-100',
        icon: (
          <svg className="w-5 h-5 text-accent-600 dark:text-accent-300" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
          </svg>
        ),
      },
    }

    const style = typeStyles[type]

    return (
      <div
        ref={ref}
        // Errors and warnings interrupt a screen reader; "saved" and "FYI" wait their turn.
        role={type === 'error' || type === 'warning' ? 'alert' : 'status'}
        className={`
          flex items-start gap-3 p-4 rounded-[var(--radius-md)] border-l-4 shadow-lg
          ${TOAST_ANIMATION_CLASSES}
          ${style.bg} ${style.border} ${style.text}
          ${className}
        `.trim().replace(/\s+/g, ' ')}
        {...props}
      >
        <div className="flex-shrink-0 mt-0.5">
          {style.icon}
        </div>

        <div className="flex-1 min-w-0">
          <p className="font-semibold">{message}</p>
          {description && (
            <p className="mt-1 text-sm opacity-90">{description}</p>
          )}
          {action && (
            <button
              type="button"
              onClick={() => {
                action.onClick()
                onClose?.()
              }}
              className="mt-1.5 text-sm font-semibold underline underline-offset-2 hover:opacity-80"
            >
              {action.label}
            </button>
          )}
        </div>

        {showCloseButton && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="flex-shrink-0 -m-2 min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
            aria-label="Dismiss notification"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    )
  }
)

Toast.displayName = 'Toast'
