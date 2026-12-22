import { HTMLAttributes, forwardRef } from 'react'

// ============================================================================
// TYPES
// ============================================================================

export interface ProgressBarProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Current value
   */
  value: number

  /**
   * Max value (defaults to 100, i.e. `value` is a percentage)
   */
  max?: number

  /**
   * Size of the bar
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Color variant
   */
  variant?: 'accent' | 'success' | 'warn' | 'danger' | 'neutral'

  /**
   * Optional label shown above the bar
   */
  label?: string

  /**
   * Show the numeric percentage to the right of the label
   */
  showValue?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

const sizeStyles = {
  sm: 'h-1',
  md: 'h-2',
  lg: 'h-3',
}

const variantStyles = {
  accent: 'bg-[var(--action)]',
  success: 'bg-[var(--text-success)]',
  warn: 'bg-[var(--text-warn)]',
  danger: 'bg-[var(--danger)]',
  neutral: 'bg-[var(--border-control)]',
}

export const ProgressBar = forwardRef<HTMLDivElement, ProgressBarProps>(
  (
    {
      value,
      max = 100,
      size = 'md',
      variant = 'accent',
      label,
      showValue = false,
      className = '',
      ...props
    },
    ref
  ) => {
    const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0

    return (
      <div ref={ref} className={className} {...props}>
        {(label || showValue) && (
          <div className="flex items-center justify-between mb-2 text-meta">
            {label && <span className="font-medium text-[var(--text-primary)]">{label}</span>}
            {showValue && <span className="text-[var(--text-muted)]">{Math.round(pct)}%</span>}
          </div>
        )}
        <div
          className={`w-full rounded-full bg-[var(--surface-sunken)] overflow-hidden ${sizeStyles[size]}`}
          role="progressbar"
          aria-valuenow={value}
          aria-valuemin={0}
          aria-valuemax={max}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ease-out ${variantStyles[variant]}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    )
  }
)

ProgressBar.displayName = 'ProgressBar'
