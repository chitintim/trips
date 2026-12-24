import { ButtonHTMLAttributes, MouseEvent, forwardRef, useEffect, useId, useRef, useState } from 'react'
import { useOnline } from '../../../lib/useOnline'

// ============================================================================
// TYPES
// ============================================================================

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * - primary: filled. At most one on a screen or sheet, named for what it does.
   *   While something is `missing` it is drawn tonal instead (soft teal, teal outline and words): a tap still says what is missing. It is filled once complete.
   * - secondary: outlined. The alternative.
   * - quiet: teal text, no box. "See all 12", "Change the rate".
   * - danger: filled red. Only the last step of "Are you sure?".
   * - danger-quiet: red text. "Remove from trip", "Delete".
   * - danger-outline: red outline and red text: the last step while something still has to be typed ("Delete my account"), and a destructive button
   *   that stands alone ("Reset replies").
   * Old names: `outline` is `secondary`, `ghost` is `quiet`.
   */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-quiet' | 'danger-outline' | 'ghost' | 'outline'

  /**
   * sm is 44px (beside a heading, in a row); md and lg are 48px. Text is 16px in all of them.
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Show loading spinner and disable interaction.
   *
   * Separately from this prop: when `onClick` returns a promise, the button ignores further clicks until that promise
   * settles and shows the spinner meanwhile. That is the app-wide guard against a double tap saving twice.
   */
  isLoading?: boolean

  /**
   * Make button full width
   */
  fullWidth?: boolean

  /**
   * Icon to show before the text
   */
  leftIcon?: React.ReactNode

  /**
   * Icon to show after the text
   */
  rightIcon?: React.ReactNode

  /**
   * What still has to be filled in. The button keeps its full colour; tapping it does not call `onClick` but says `text` under the button and moves to the
   * field with id `field`. Use this instead of `disabled` whenever the person can put it right; keep `disabled` for "not possible now" (offline, saving).
   *
   * Passing the prop at all (also `null`) keeps a line's space under the button, so nothing jumps when the form becomes complete. Pass `null`, never
   * `undefined`, for "nothing missing": leaving the prop out draws a bare button, and switching between the two would remount it.
   */
  missing?: MissingField | null

  /**
   * This button saves something, or opens the form that does. With no connection it is drawn unavailable (faded, `aria-disabled`)
   * and does nothing: nothing is queued, and the offline banner says why. It stays focusable.
   */
  write?: boolean
}

export interface MissingField {
  /** "Add an amount." */
  text: string
  /** The id of the field to move to. */
  field?: string
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Back-compat note: v1 had an `outline` variant. It now renders identically
 * to `secondary` so existing call sites (`variant="outline"`) keep
 * compiling and rendering a sensible bordered button.
 */
function resolveVariant(
  variant: ButtonProps['variant']
): 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-quiet' | 'danger-outline' {
  if (variant === 'outline') return 'secondary'
  if (variant === 'ghost') return 'quiet'
  return variant ?? 'primary'
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant,
      size = 'md',
      isLoading = false,
      fullWidth = false,
      leftIcon,
      rightIcon,
      missing,
      write = false,
      disabled,
      children,
      className = '',
      onClick,
      ...props
    },
    ref
  ) => {
    const resolvedVariant = resolveVariant(variant)
    // Busy is not `disabled`: a disabled button drops the focus to the page. It is marked unavailable instead and ignores taps.
    const isDisabled = disabled
    const online = useOnline()
    const offline = write && !online
    const unusable = disabled || offline

    // Double-submit guard: a ref (not state) so a second click in the same tick is already ignored.
    const busyRef = useRef(false)
    const mountedRef = useRef(true)
    const [pending, setPending] = useState(false)
    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
      }
    }, [])
    const showSpinner = isLoading || pending

    const noteId = useId()
    const [showMissing, setShowMissing] = useState(false)
    // Once it has been filled in, a later gap waits for the next tap before saying so again.
    if (!missing && showMissing) setShowMissing(false)
    // While the field the line is about is marked (tapped and pointed at), the field names the line too. Again after every render: the line
    // may have moved on to another field, or the field may have drawn its attributes afresh.
    const markedField = showMissing ? missing?.field : undefined
    useEffect(() => {
      const field = markedField ? document.getElementById(markedField) : null
      if (!field) return
      const ids = () => (field.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== noteId)
      field.setAttribute('aria-describedby', [...ids(), noteId].join(' '))
      // The line is showing as an error, so the field says it is wrong too.
      const entry = field.matches('input, select, textarea')
      if (entry) field.setAttribute('aria-invalid', 'true')
      return () => {
        // The shared fields draw their own error under `<id>-error`: while that shows, the field stays marked.
        if (entry) field.setAttribute('aria-invalid', String(!!document.getElementById(`${markedField}-error`)))
        const rest = ids().join(' ')
        if (rest) field.setAttribute('aria-describedby', rest)
        else field.removeAttribute('aria-describedby')
      }
    })
    const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
      if (offline || isLoading) {
        e.preventDefault()
        return
      }
      if (missing) {
        e.preventDefault() // a submit button must not submit either
        setShowMissing(true)
        if (missing.field) document.getElementById(missing.field)?.focus()
        return
      }
      if (busyRef.current) {
        e.preventDefault()
        return
      }
      const result = onClick?.(e) as unknown
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        busyRef.current = true
        setPending(true)
        const settle = () => {
          busyRef.current = false
          if (mountedRef.current) setPending(false)
        }
        ;(result as PromiseLike<unknown>).then(settle, (err: unknown) => {
          settle()
          throw err
        })
      }
    }

    const baseStyles = `
      inline-flex items-center justify-center
      font-semibold text-body
      rounded-control
      transition-colors duration-150
      press-scale
      focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]
      disabled:cursor-not-allowed ${missing && !disabled ? '' : 'disabled:opacity-50'} ${offline || isLoading ? 'cursor-not-allowed opacity-50' : ''}
      select-none
      ${fullWidth ? 'w-full' : ''}
    `

    const sizeStyles = {
      sm: 'px-3 py-2 min-h-11 gap-2',
      md: 'px-4 py-3 min-h-12 gap-2',
      lg: 'px-4 py-3 min-h-12 gap-2',
    }

    const variantStyles = {
      primary: 'bg-[var(--action)] text-[var(--on-action)] hover:bg-[var(--action-pressed)] active:bg-[var(--action-pressed)]',
      secondary: 'border border-[var(--border-control)] text-[var(--text-primary)] hover:bg-[var(--surface-sunken)] active:bg-[var(--surface-sunken)]',
      quiet: 'text-[var(--text-action)] hover:bg-[var(--action-soft)] active:bg-[var(--action-soft)]',
      danger: 'bg-[var(--danger)] text-[var(--on-danger)]',
      'danger-outline': 'border border-[var(--text-danger)] text-[var(--text-danger)] hover:bg-[var(--surface-danger-soft)] active:bg-[var(--surface-danger-soft)]',
      'danger-quiet': 'text-[var(--text-danger)] hover:bg-[var(--surface-danger-soft)] active:bg-[var(--surface-danger-soft)]',
    }

    // Not ready is said by the look as well as by the line under it: never grey, never faded, still a button.
    // A button that cannot be used at all (`disabled`) is a different thing and looks it: faded, with no outline and no line.
    const tonal = resolvedVariant === 'primary' && !!missing && !unusable
    const look = tonal
      ? 'border border-[var(--action)] bg-[var(--action-soft)] text-[var(--text-action)] hover:border-[var(--action-pressed)] active:border-[var(--action-pressed)]'
      : variantStyles[resolvedVariant]
    const buttonClasses = `
      ${baseStyles}
      ${sizeStyles[size]}
      ${look}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    const button = (
      <button
        ref={ref}
        // A button submits a form only when it says so: an unmarked one inside a sheet must never save it by accident.
        type="button"
        disabled={isDisabled}
        aria-busy={showSpinner || undefined}
        data-tonal={tonal ? '' : undefined}
        data-write={write ? '' : undefined}
        aria-disabled={offline || isLoading || undefined}
        className={buttonClasses}
        {...props}
        aria-describedby={[props['aria-describedby'], missing && !unusable ? noteId : null].filter(Boolean).join(' ') || undefined}
        onClick={handleClick}
      >
        {showSpinner && (
          <svg
            className="animate-spin -ml-1 h-4 w-4"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}

        {!showSpinner && leftIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">
            {leftIcon}
          </span>
        )}

        {children && <span>{children}</span>}

        {!showSpinner && rightIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">
            {rightIcon}
          </span>
        )}
      </button>
    )
    if (missing === undefined) return button
    // The same elements whether or not something is missing: a changed wrapper would remount the button and lose its focus.
    return (
      <span className={`inline-flex min-w-0 flex-col gap-1 ${fullWidth ? 'w-full' : ''}`}>
        {button}
        <span id={noteId} className={`block min-h-5 text-center text-meta text-pretty ${showMissing && missing ? 'text-[var(--text-danger)]' : 'text-[var(--text-muted)]'}`}>
          {/* A new element on the tap, so that it is read out. */}
          {missing && !unusable && (showMissing ? <span role="alert">{missing.text}</span> : missing.text)}
        </span>
      </span>
    )
  }
)

Button.displayName = 'Button'
