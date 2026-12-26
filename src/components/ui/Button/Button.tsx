import { ButtonHTMLAttributes, MouseEvent, forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { useCanWrite } from '../../../lib/useCanWrite'
import { BLOCKED_LOOK, type Blocked } from '../blocked'
import { useSharedReason } from '../useSharedReason'
import { Icon } from '../Icon'
import { focusThing, isField } from '../focusThing'

// ============================================================================
// TYPES
// ============================================================================

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /**
   * - primary: filled, always: complete or not. At most one on a screen or sheet, named for what it does.
   *   What is `missing` is named under it, and a tap goes there.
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
   * field (or group) with id `field`. Use this whenever the person can put it right on this screen.
   *
   * Passing the prop at all (also `null`) keeps a line's space under the button, so nothing jumps when the form becomes complete. Pass `null`, never
   * `undefined`, for "nothing missing": leaving the prop out draws a bare button, and switching between the two would remount it.
   */
  missing?: MissingField | null

  /**
   * Why it cannot work now, or where it has to be put right (never on this screen: that is `missing`). Drawn grey with an icon and the reason
   * under it, `aria-disabled` and focusable; a tap only repeats the reason. Wins over `missing`.
   */
  blocked?: Blocked | null

  /** This button saves something, or opens the form that does: blocked by itself while nothing can be saved (useCanWrite). */
  write?: boolean
}

export interface MissingField {
  /** "Add an amount." */
  text: string
  /** The id of the field to move to. */
  field: string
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

/** The classes that say where a button sits among its neighbours: they go to the wrapper too, so it takes the same place. */
const placing = (className: string) => className.split(/\s+/).filter((c) => /^(?:[a-z-]+:)*(?:flex-(?:1|auto|none)|grow|shrink-0|self-|ml-auto|mr-auto|col-span-|min-w-|max-w-)/.test(c)).join(' ')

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
      blocked: given,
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
    const cannot = useCanWrite()
    // Passed at all (`null` included), so the wrapper below does not come and go as the reason does.
    const takesReason = given !== undefined
    const block: (Blocked & { icon: 'offline' | 'blocked' }) | null =
      write && cannot
        ? { text: cannot.text, icon: cannot.why === 'offline' ? 'offline' : 'blocked' }
        : given
          ? { ...given, icon: 'blocked' }
          : null
    // Not `disabled` while blocked: it stays focusable and says why.
    const isDisabled = disabled && !block
    const unusable = isDisabled || !!block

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
    const node = useRef<HTMLButtonElement>(null)
    // A wrapper that appears or goes draws the button afresh: the focus goes with it. Read before the new drawing is put on the page.
    const hadFocus = useRef(false)
    hadFocus.current = typeof document !== 'undefined' && !!node.current && document.activeElement === node.current
    useLayoutEffect(() => {
      if (hadFocus.current && (!document.activeElement || document.activeElement === document.body)) node.current?.focus({ preventScroll: true })
    })
    useImperativeHandle(ref, () => node.current as HTMLButtonElement)
    // Said again, and heavier, each time a blocked button is tapped.
    const [tapped, setTapped] = useState(0)
    if (!block && tapped) setTapped(0)
    // Several in one place: the reason is written once, under the main button; the others are described by that line.
    const main = resolvedVariant === 'primary' || resolvedVariant === 'danger'
    const sharedId = useSharedReason(node, block && !main && !block.action ? block.text : null, noteId)
    const [showMissing, setShowMissing] = useState(false)
    // Once it has been filled in, a later gap waits for the next tap before saying so again.
    if (!missing && showMissing) setShowMissing(false)
    // While the field the line is about is marked (tapped and pointed at), the field names the line too. Again after every render: the line
    // may have moved on to another field, or the field may have drawn its attributes afresh.
    const markedField = showMissing ? missing?.field : undefined
    useEffect(() => {
      const field = markedField ? document.getElementById(markedField) : null
      if (!field) return
      // A group of choices cannot be "invalid": it gets an outline (index.css) instead.
      const group = !isField(field)
      if (group) field.setAttribute('data-missing', '')
      const ids = () => (field.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id && id !== noteId)
      field.setAttribute('aria-describedby', [...ids(), noteId].join(' '))
      // The line is showing as an error, so the field says it is wrong too.
      const entry = field.matches('input, select, textarea')
      if (entry) field.setAttribute('aria-invalid', 'true')
      return () => {
        // The shared fields draw their own error under `<id>-error`: while that shows, the field stays marked.
        if (entry) field.setAttribute('aria-invalid', String(!!document.getElementById(`${markedField}-error`)))
        if (group) field.removeAttribute('data-missing')
        const rest = ids().join(' ')
        if (rest) field.setAttribute('aria-describedby', rest)
        else field.removeAttribute('aria-describedby')
      }
    })
    const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
      if (block || isLoading) {
        e.preventDefault()
        if (block) setTapped((n) => n + 1)
        return
      }
      if (missing) {
        e.preventDefault() // a submit button must not submit either
        setShowMissing(true)
        if (missing.field) focusThing(document.getElementById(missing.field), { block: 'center' })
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
      disabled:cursor-not-allowed ${isLoading ? 'cursor-not-allowed' : ''}
      select-none max-w-full whitespace-normal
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

    // Blocked and `disabled` are one look for every variant, red ones included: grey, never faded. Busy keeps its own colour.
    const look = block || (isDisabled && !showSpinner) ? BLOCKED_LOOK : variantStyles[resolvedVariant]
    const buttonClasses = `
      ${baseStyles}
      ${sizeStyles[size]}
      ${look}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    const button = (
      <button
        ref={node}
        // A button submits a form only when it says so: an unmarked one inside a sheet must never save it by accident.
        type="button"
        disabled={isDisabled}
        aria-busy={showSpinner || undefined}
        data-incomplete={missing && !unusable ? '' : undefined}
        data-blocked={block ? '' : undefined}
        data-write={write ? '' : undefined}
        aria-disabled={!!block || isLoading || undefined}
        className={buttonClasses}
        {...props}
        aria-describedby={[props['aria-describedby'], block ? (sharedId ?? noteId) : missing && !unusable ? noteId : null].filter(Boolean).join(' ') || undefined}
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

        {!showSpinner && block && <Icon name={block.icon} size={20} />}

        {!showSpinner && !block && leftIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">
            {leftIcon}
          </span>
        )}

        {children && <span>{children}</span>}

        {!showSpinner && !block && rightIcon && (
          <span className="inline-flex shrink-0" aria-hidden="true">
            {rightIcon}
          </span>
        )}
      </button>
    )
    const reason = block && !sharedId
    // A button that only saves has no wrapper until it has something to say, so it sits in its row or column as any button.
    if (missing === undefined && !takesReason && !reason) return button
    // The same elements whether or not something is missing: a changed wrapper would remount the button and lose its focus.
    return (
      // design-ok: 4px between a button and its own line of words
      <span className={`inline-flex min-w-0 flex-col ${block?.action ? 'gap-2' : 'gap-1'} ${fullWidth ? 'w-full' : ''} ${placing(className)}`}>
        {button}
        <span
          id={noteId}
          data-blocked-line={reason && main ? block.text : undefined}
          className={`block text-center ${reason && block.text.length >= 120 ? 'text-body' : 'text-meta'} text-pretty ${missing === undefined && !reason ? 'hidden' : 'min-h-5'} ${!block && showMissing && missing ? 'text-[var(--text-danger)]' : 'text-[var(--text-secondary)]'} ${tapped ? 'font-semibold' : ''}`}
        >
          {/* A new element on the tap, so that it is read out. Red only for what is missing, and only after a tap. */}
          {block ? (
            reason && (tapped ? <span key={tapped} role="alert">{block.text}</span> : block.text)
          ) : (
            missing && !unusable && (showMissing ? (
              <span role="alert" className="inline-flex items-start justify-center gap-1">
                <Icon name="error" size={20} />
                <span>{missing.text}</span>
              </span>
            ) : missing.text)
          )}
        </span>
        {reason && block.action && (
          <Button variant="quiet" size="sm" className="self-center" onClick={block.action.onClick}>
            {block.action.label}
          </Button>
        )}
      </span>
    )
  }
)

Button.displayName = 'Button'
