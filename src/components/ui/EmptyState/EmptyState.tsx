import { HTMLAttributes, forwardRef } from 'react'

// ============================================================================
// TYPES
// ============================================================================

export interface EmptyStateProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Icon to display (optional). Accepts an emoji string or any ReactNode
   * (e.g. a lucide-react icon).
   */
  icon?: React.ReactNode

  /**
   * Title text
   */
  title: string

  /**
   * Description text
   */
  description?: string

  /**
   * Action button or element to display
   */
  action?: React.ReactNode

  /**
   * Compact variant for use inside cards / smaller containers
   */
  compact?: boolean

  /** 2 where the title is the first thing under the page's own heading. */
  headingLevel?: 2 | 3
}

// ============================================================================
// COMPONENT
// ============================================================================

export const EmptyState = forwardRef<HTMLDivElement, EmptyStateProps>(
  (
    {
      icon,
      title,
      description,
      action,
      compact = false,
      headingLevel = 3,
      className = '',
      ...props
    },
    ref
  ) => {
    const Heading = headingLevel === 2 ? 'h2' : 'h3'
    return (
      <div ref={ref} className={`flex flex-col items-center justify-center gap-3 px-4 text-center ${compact ? 'py-6' : 'py-8'} ${className}`} {...props}>
        {icon && <div className="flex text-[var(--text-muted)]">{icon}</div>}
        <div className="max-w-sm break-words">
          <Heading className="text-body font-medium text-[var(--text-primary)]">{title}</Heading>
          {description && <p className="text-meta text-[var(--text-muted)]">{description}</p>}
        </div>
        {action && <div className="flex items-center gap-3">{action}</div>}
      </div>
    )
  }
)

EmptyState.displayName = 'EmptyState'
