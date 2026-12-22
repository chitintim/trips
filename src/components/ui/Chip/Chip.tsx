import { HTMLAttributes, forwardRef } from 'react'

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

  /**
   * Size
   */
  size?: 'sm' | 'md'

  disabled?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Chip = forwardRef<HTMLButtonElement, ChipProps>(
  (
    {
      selected = false,
      onClick,
      onDismiss,
      icon,
      size = 'md',
      disabled,
      className = '',
      children,
      ...props
    },
    ref
  ) => {
    // Visible heights are 32px (sm) and 36px (md); the ::before extends the
    // tap area to 44px without changing the look. Keep 8px between chips so
    // neighbouring tap areas do not overlap.
    const sizeStyles = {
      sm: 'h-8 text-xs gap-1 before:-inset-y-1.5',
      md: 'h-9 text-sm gap-1.5 before:-inset-y-1',
    }
    const padStyles = {
      sm: onDismiss ? 'pl-2.5 pr-1' : 'px-2.5',
      md: onDismiss ? 'pl-3 pr-1.5' : 'px-3',
    }
    const stateStyles = selected
      ? 'bg-accent-600 border-accent-600 text-white'
      : 'bg-[var(--surface-raised)] border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--surface-sunken)]'

    const body = (
      <button
        ref={ref}
        type="button"
        disabled={disabled}
        onClick={onClick}
        aria-pressed={selected}
        className={`
          relative before:absolute before:inset-x-0 before:content-['']
          inline-flex items-center rounded-[var(--radius-full)] border font-medium
          transition-colors duration-150
          disabled:opacity-40 disabled:cursor-not-allowed
          ${sizeStyles[size]}
          ${onDismiss ? 'rounded-r-none border-r-0' : ''}
          ${padStyles[size]}
          ${stateStyles}
          ${onDismiss ? '' : className}
        `.trim().replace(/\s+/g, ' ')}
        {...props}
      >
        {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
        <span>{children}</span>
      </button>
    )

    if (!onDismiss) return body

    // The remove control is a sibling button, never nested inside the chip
    // button (nested interactive elements confuse screen readers and taps).
    return (
      <span className={`inline-flex items-stretch ${className}`}>
        {body}
        <button
          type="button"
          disabled={disabled}
          onClick={onDismiss}
          aria-label="Remove"
          className={`
            relative before:absolute before:inset-x-0 before:content-[''] ${size === 'sm' ? 'before:-inset-y-1.5' : 'before:-inset-y-1'}
            shrink-0 inline-flex items-center justify-center rounded-r-[var(--radius-full)] border border-l-0 pl-0.5 pr-2
            ${size === 'sm' ? 'h-8' : 'h-9'}
            disabled:opacity-40 disabled:cursor-not-allowed
            ${stateStyles}
            ${selected ? 'hover:bg-accent-700' : 'hover:bg-[var(--border-subtle)]'}
          `.trim().replace(/\s+/g, ' ')}
        >
          <svg className={size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5'} fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </span>
    )
  }
)

Chip.displayName = 'Chip'
