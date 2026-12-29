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
   * Small count bubble after the label (e.g. open items in that segment).
   * Hidden when undefined or 0 — a zero-count bubble is just noise.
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
  size = 'md',
  fullWidth = false,
  className = '',
  ...props
}: SegmentedControlProps<T>) {
  const sizeStyles = {
    // The visible button is 32/36px; the ::before extends the tap area to 44px.
    sm: 'h-8 text-xs px-2.5 before:-inset-y-1.5',
    md: 'h-9 text-sm px-3.5 before:-inset-y-1',
  }

  return (
    <div
      role="tablist"
      onKeyDown={onTablistKeyDown}
      className={`
        inline-flex flex-wrap max-w-full items-center gap-0.5 p-1 rounded-[var(--radius-md)]
        bg-[var(--surface-sunken)]
        ${fullWidth ? 'w-full' : ''}
        ${className}
      `.trim().replace(/\s+/g, ' ')}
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
            className={`
              relative before:absolute before:inset-x-0 before:content-['']
              inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] font-medium
              transition-all duration-150
              disabled:opacity-40 disabled:cursor-not-allowed
              ${fullWidth ? 'flex-1' : ''}
              ${sizeStyles[size]}
              ${isActive
                ? 'bg-[var(--surface-raised)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }
            `.trim().replace(/\s+/g, ' ')}
          >
            {option.icon && <span aria-hidden="true">{option.icon}</span>}
            <span className="whitespace-nowrap">{option.label}</span>
            {option.badge != null && option.badge > 0 && (
              <span
                aria-label={`${option.badge} open`}
                className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-danger-500 text-white text-[11px] font-bold leading-none"
              >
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
