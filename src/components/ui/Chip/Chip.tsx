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

  /** A tick before the words when chosen: for a group where several can be chosen, so that chosen is told by more than a tint. */
  mark?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(
  ({ selected = false, onClick, onDismiss, icon, size: _size, disabled, mark, className = '', children, ...props }, ref) => {
    // The look is the `chip` utility in src/index.css, shared with the wrapped tabs.
    const shared = 'chip transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:border-[var(--border-default)] disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)]'
    const chosen = selected ? '' : undefined

    const body = (
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-pressed={selected}
        data-selected={chosen}
        className={`text-left ${shared} ${onDismiss ? 'rounded-r-none border-r-0 pr-2' : className}`.trim()}
        {...props}
      >
        {mark && selected && <Icon name="check" size={20} />}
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
          data-selected={chosen}
          className={`w-11 shrink-0 rounded-l-none border-l-0 px-0 ${shared}`}
        >
          <Icon name="close" size={20} />
        </button>
      </span>
    )
  }
)

Chip.displayName = 'Chip'
