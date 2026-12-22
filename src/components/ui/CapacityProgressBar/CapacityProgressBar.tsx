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

  // Determine color based on capacity
  const getBarColor = () => {
    if (!capacityLimit) return 'bg-accent-500'
    if (confirmedCount >= capacityLimit) return 'bg-danger-500'
    if (confirmedPercentage >= 80) return 'bg-warn-500'
    return 'bg-success-500'
  }

  const getBarBgColor = () => {
    if (!capacityLimit) return 'bg-[var(--border-accent-soft)]'
    if (confirmedCount >= capacityLimit) return 'bg-[var(--border-danger-soft)]'
    if (confirmedPercentage >= 80) return 'bg-[var(--border-warn-soft)]'
    return 'bg-[var(--border-success-soft)]'
  }

  const getPipelineColor = () => {
    if (!capacityLimit) return 'bg-accent-300'
    if (confirmedCount >= capacityLimit) return 'bg-danger-300'
    if (confirmedPercentage >= 80) return 'bg-warn-300'
    return 'bg-success-300'
  }

  // Size classes
  const sizeClasses = {
    sm: 'h-1.5',
    md: 'h-2',
    lg: 'h-3',
  }

  const textSizeClasses = {
    sm: 'text-xs',
    md: 'text-sm',
    lg: 'text-base',
  }


  return (
    <div className={`space-y-2 ${className}`} {...props}>
      {/* Progress Bar */}
      <div className="space-y-1.5">
        {/* Bar */}
        {capacityLimit && (
          <div className={`relative w-full ${getBarBgColor()} rounded-full overflow-hidden ${sizeClasses[size]}`}>
            {/* Pipeline (conditional) - lighter color */}
            {conditionalCount > 0 && (
              <div
                className={`absolute inset-y-0 left-0 ${getPipelineColor()} rounded-full transition-all duration-300 ease-out`}
                style={{ width: `${pipelinePercentage}%` }}
              />
            )}
            {/* Confirmed - solid color on top */}
            <div
              className={`relative ${getBarColor()} ${sizeClasses[size]} rounded-full transition-all duration-300 ease-out`}
              style={{ width: `${confirmedPercentage}%` }}
            />
          </div>
        )}

        {/* Simplified text - single line */}
        <div className={`flex items-center justify-between ${textSizeClasses[size]}`}>
          <span className="font-medium text-[var(--text-primary)]">
            {capacityLine(confirmedCount, capacityLimit || null)}
          </span>
          {conditionalCount > 0 && (
            <span className="text-sm text-[var(--text-muted)]">
              +{conditionalCount} not sure
            </span>
          )}
        </div>

        {invitedOverCapacityNote(invitedCount, capacityLimit) && (
          <div className="text-xs text-[var(--text-muted)]">{invitedOverCapacityNote(invitedCount, capacityLimit)}</div>
        )}

        {/* Waitlist indicator */}
        {waitlistCount > 0 && (
          <div className="text-xs text-[var(--text-muted)]">
            {waitlistCount} on the waitlist
          </div>
        )}
      </div>
    </div>
  )
}

CapacityProgressBar.displayName = 'CapacityProgressBar'
