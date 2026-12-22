import { HTMLAttributes, forwardRef } from 'react'
import { Icon } from '../Icon'

// ============================================================================
// TYPES
// ============================================================================

export interface ChipProps extends Omit<HTMLAttributes<HTMLButtonElement>, 'onClick'> {
  /**
   * Whether the chip is in its selected/active state
   */
  selected?: boolean

  /**
   * Called when the chip body is clicked (e.g. to toggle a filter)
   */
  onClick?: () => void

  /**
   * Show a dismiss (x) button; called when it's clicked
   */
  onDismiss?: () => void

  /**
   * Leading icon/emoji
   */
  icon?: React.ReactNode

  /** Accepted; every chip is 44px high. */
  size?: 'sm' | 'md'

  disabled?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(
  ({ selected = false, onClick, onDismiss, icon, size: _size, disabled, className = '', children, ...props }, ref) => {
    const stateStyles = selected
      ? 'border-[var(--action)] bg-[var(--action-soft)] text-[var(--text-action)] font-semibold'
      : 'border-[var(--border-default)] bg-[var(--surface-raised)] text-[var(--text-primary)] font-medium hover:bg-[var(--surface-sunken)]'
    const shared = 'border text-meta transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:opacity-40'

    const body = (
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-pressed={selected}
        className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 py-2 text-left ${shared} ${stateStyles} ${
          onDismiss ? 'rounded-l-full border-r-0 pl-4 pr-2' : `rounded-full px-4 ${className}`
        }`.trim()}
        {...props}
      >
        {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
        <span className="min-w-0 break-words">{children}</span>
      </button>
    )

    if (!onDismiss) return body

    // The remove control is a sibling button, never nested inside the chip
    // button (nested interactive elements confuse screen readers and taps).
    return (
      <span className={`inline-flex max-w-full items-stretch ${className}`.trim()}>
        {body}
        <button
          type="button"
          disabled={disabled}
          onClick={onDismiss}
          aria-label="Remove"
          className={`inline-flex min-h-11 w-11 shrink-0 items-center justify-center rounded-r-full border-l-0 ${shared} ${stateStyles}`}
        >
          <Icon name="close" size={20} />
        </button>
      </span>
    )
  }
)

Chip.displayName = 'Chip'
