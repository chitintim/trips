import { HTMLAttributes } from 'react'
import { onTablistKeyDown } from './tablistKeys'

// ============================================================================
// TYPES
// ============================================================================

export interface SegmentedControlOption<T extends string = string> {
  value: T
  label: string
  icon?: React.ReactNode
  disabled?: boolean
  /**
   * A plain number after the label (e.g. open items in that segment).
   * Hidden when undefined or 0.
   */
  badge?: number
  /** id of the panel this segment switches, for aria-controls. */
  controls?: string
}

export interface SegmentedControlProps<T extends string = string>
  extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  options: SegmentedControlOption<T>[]
  value: T
  onChange: (value: T) => void
  size?: 'sm' | 'md'
  fullWidth?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  size: _size,
  fullWidth = false,
  className = '',
  ...props
}: SegmentedControlProps<T>) {
  return (
    // design-ok: the segments of one control are 4px apart (142, 3.2)
    <div
      role="tablist"
      onKeyDown={onTablistKeyDown}
      className={`inline-flex max-w-full flex-nowrap items-stretch gap-1 rounded-control bg-[var(--surface-sunken)] p-1 ${fullWidth ? 'w-full' : ''} ${className}`.trim()}
      {...props}
    >
      {options.map((option) => {
        const isActive = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-controls={option.controls}
            tabIndex={isActive ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-control px-2 text-meta transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--action)] disabled:cursor-not-allowed disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)] ${
              fullWidth ? 'flex-auto' : ''
            } ${
              isActive
                ? 'bg-[var(--segment-on)] font-semibold text-[var(--text-primary)] shadow-[inset_0_0_0_1.5px_var(--segment-ring)]'
                : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {option.icon && <span aria-hidden="true">{option.icon}</span>}
            <span className="whitespace-nowrap">{option.label}</span>
            {option.badge != null && option.badge > 0 && (
              <span aria-label={`${option.badge} open`} className="font-normal tabular-nums text-[var(--text-muted)]">
                {option.badge > 99 ? '99+' : option.badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

SegmentedControl.displayName = 'SegmentedControl'
