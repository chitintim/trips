import { HTMLAttributes, forwardRef } from 'react'

// ============================================================================
// TYPES
// ============================================================================

export interface StatCardProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Small label above the value (e.g. "Total spent")
   */
  label: string

  /**
   * Main value (e.g. "£1,240.50")
   */
  value: string | number

  /**
   * Optional delta/change indicator (e.g. "+£120 vs estimate", "-4%")
   */
  delta?: string

  /**
   * Direction of the delta, drives color (up=success by default unless
   * `deltaInverse` flips it, e.g. spend increases are usually bad)
   */
  deltaDirection?: 'up' | 'down' | 'neutral'

  /**
   * When true, an "up" delta is styled as bad (danger) and "down" as good
   * (success) — useful for spend/overspend stats where more is worse.
   */
  deltaInverse?: boolean

  /**
   * Icon shown top-right (e.g. a lucide-react icon)
   */
  icon?: React.ReactNode

  /**
   * Visual size
   */
  size?: 'sm' | 'md'
}

// ============================================================================
// COMPONENT
// ============================================================================

export const StatCard = forwardRef<HTMLDivElement, StatCardProps>(
  (
    {
      label,
      value,
      delta,
      deltaDirection = 'neutral',
      deltaInverse = false,
      icon,
      size = 'md',
      className = '',
      ...props
    },
    ref
  ) => {
    const isGood = deltaInverse ? deltaDirection === 'down' : deltaDirection === 'up'
    const isBad = deltaInverse ? deltaDirection === 'up' : deltaDirection === 'down'

    const deltaColor = isGood ? 'text-[var(--text-success)]' : isBad ? 'text-[var(--text-danger)]' : 'text-[var(--text-muted)]'

    return (
      <div ref={ref} className={`rounded-card bg-[var(--surface-raised)] p-4 ${className}`.trim()} {...props}>
        <div className="flex items-start justify-between gap-2">
          <span className="text-meta font-medium text-[var(--text-secondary)]">{label}</span>
          {icon && (
            <span className="shrink-0 text-[var(--text-muted)]" aria-hidden="true">
              {icon}
            </span>
          )}
        </div>

        <div className={`mt-1 break-words tabular-nums text-[var(--text-primary)] ${size === 'sm' ? 'text-heading' : 'text-title'}`}>{value}</div>

        {delta && (
          <div className={`mt-1 text-meta font-medium ${deltaColor}`}>
            {deltaDirection === 'up' && '↑ '}
            {deltaDirection === 'down' && '↓ '}
            {delta}
          </div>
        )}
      </div>
    )
  }
)

StatCard.displayName = 'StatCard'
