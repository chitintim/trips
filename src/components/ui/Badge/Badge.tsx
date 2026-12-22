import { HTMLAttributes, forwardRef } from 'react'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  /**
   * success (Booked, green), warning (Needs you, amber), error (Overdue, red), neutral (Archived). `primary`, `secondary` and `info` look like
   * neutral. At most one badge per row.
   */
  variant?: 'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'info' | 'neutral'

  /** Accepted; every size looks the same. */
  size?: 'sm' | 'md' | 'lg'

  /** Accepted; there is no dot. */
  dot?: boolean

  /**
   * Allow the badge text to wrap onto several lines instead of the default single line. For badges carrying free-form words (section or expense
   * titles), so they wrap inside a narrow card rather than spilling out of it.
   */
  wrap?: boolean
}

const NEUTRAL = 'bg-[var(--surface-sunken)] text-[var(--text-secondary)]'

const VARIANT: Record<NonNullable<BadgeProps['variant']>, string> = {
  primary: NEUTRAL,
  secondary: NEUTRAL,
  info: NEUTRAL,
  neutral: NEUTRAL,
  success: 'bg-[var(--surface-success-soft)] text-[var(--text-success)]',
  warning: 'bg-[var(--surface-warn-soft)] text-[var(--text-warn)]',
  error: 'bg-[var(--surface-danger-soft)] text-[var(--text-danger)]',
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ variant = 'primary', size: _size, dot: _dot, wrap = false, className = '', children, ...props }, ref) => (
    <span
      ref={ref}
      className={`inline-flex items-center rounded-badge px-2 py-[2px] text-label font-semibold ${wrap ? 'max-w-full whitespace-normal break-words text-left' : 'whitespace-nowrap'} ${VARIANT[variant]} ${className}`.trim()}
      {...props}
    >
      {children}
    </span>
  )
)

Badge.displayName = 'Badge'
