import { HTMLAttributes } from 'react'
import { capacityLine, invitedOverCapacityNote } from '../../../lib/capacityText'

// ============================================================================
// TYPES
// ============================================================================

export interface CapacityProgressBarProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Number of confirmed participants
   */
  confirmedCount: number

  /**
   * Maximum capacity (null = unlimited)
   */
  capacityLimit: number | null

  /**
   * Number of interested participants (shown as lighter color on bar)
   */
  interestedCount?: number

  /**
   * Number of conditional participants (shown as lighter color on bar)
   */
  conditionalCount?: number

  /**
   * Number of participants on waitlist
   */
  waitlistCount?: number

  /** People invited (active on the roster); adds a quiet note when it exceeds the capacity. */
  invitedCount?: number

  /**
   * Show detailed text below the bar
   */
  showDetails?: boolean

  /**
   * Size of the progress bar
   */
  size?: 'sm' | 'md' | 'lg'
}

// ============================================================================
// COMPONENT
// ============================================================================

export function CapacityProgressBar({
  confirmedCount,
  capacityLimit,
  interestedCount = 0,
  conditionalCount = 0,
  waitlistCount = 0,
  invitedCount,
  size = 'md',
  className = '',
  ...props
}: CapacityProgressBarProps) {
  // Calculate percentages
  const confirmedPercentage = capacityLimit
    ? Math.min(100, (confirmedCount / capacityLimit) * 100)
    : 0

  const pipelineTotal = confirmedCount + (interestedCount || 0) + conditionalCount
  const pipelinePercentage = capacityLimit
    ? Math.min(100, (pipelineTotal / capacityLimit) * 100)
    : 0

  // Full is amber, not red: nothing has failed.
  const barColor = !capacityLimit ? 'bg-[var(--action)]' : confirmedPercentage >= 80 ? 'bg-[var(--text-warn)]' : 'bg-[var(--action)]'

  const sizeClasses = {
    sm: 'h-1',
    md: 'h-2',
    lg: 'h-3',
  }

  return (
    <div className={`space-y-2 ${className}`} {...props}>
      {/* Progress Bar */}
      <div className="space-y-2">
        {/* Bar */}
        {capacityLimit && (
          <div className={`relative w-full bg-[var(--surface-sunken)] rounded-full overflow-hidden ${sizeClasses[size]}`}>
            {/* Pipeline (conditional) - lighter color */}
            {conditionalCount > 0 && (
              <div
                className={`absolute inset-y-0 left-0 bg-[var(--border-control)] rounded-full transition-all duration-300 ease-out`}
                style={{ width: `${pipelinePercentage}%` }}
              />
            )}
            {/* Confirmed - solid color on top */}
            <div
              className={`relative ${barColor} ${sizeClasses[size]} rounded-full transition-all duration-300 ease-out`}
              style={{ width: `${confirmedPercentage}%` }}
            />
          </div>
        )}

        {/* Simplified text - single line */}
        <div className={`flex items-center justify-between gap-3 text-meta`}>
          <span className="font-medium text-[var(--text-primary)]">
            {capacityLine(confirmedCount, capacityLimit || null)}
          </span>
          {conditionalCount > 0 && (
            <span className="text-meta text-[var(--text-muted)]">
              +{conditionalCount} not sure
            </span>
          )}
        </div>

        {invitedOverCapacityNote(invitedCount, capacityLimit) && (
          <div className="text-meta text-[var(--text-muted)]">{invitedOverCapacityNote(invitedCount, capacityLimit)}</div>
        )}

        {/* Waitlist indicator */}
        {waitlistCount > 0 && (
          <div className="text-meta text-[var(--text-muted)]">
            {waitlistCount} on the waitlist
          </div>
        )}
      </div>
    </div>
  )
}

CapacityProgressBar.displayName = 'CapacityProgressBar'
