import { countOf } from '../../../lib/plural'
import { diffDays, formatDate, isOverdue, useTodayLocal } from '../../../lib/time'
import { HTMLAttributes } from 'react'
import { Database } from '../../../types/database.types'
import { SelectionAvatars } from '../SelectionAvatars'
import { Icon } from '../Icon'

// ============================================================================
// TYPES
// ============================================================================

type ConditionalType = Database['public']['Enums']['conditional_type']

export interface ConditionalDependencyDisplayProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Type of conditional
   */
  conditionalType: ConditionalType

  /**
   * Date condition (if applicable)
   */
  conditionalDate?: string | null

  /**
   * User IDs that this confirmation depends on
   */
  conditionalUserIds?: string[] | null

  /**
   * All participants (to look up user details)
   */
  participants?: Array<{
    user_id: string
    confirmation_status?: string
    user?: {
      id: string
      full_name?: string
      email?: string
      avatar_data?: any
    }
  }>

  /**
   * Whether conditions are currently met
   */
  conditionsMet?: boolean

  /**
   * Show compact version
   */
  compact?: boolean

  /**
   * Size variant
   */
  size?: 'sm' | 'md' | 'lg'
}

// ============================================================================
// COMPONENT
// ============================================================================

export function ConditionalDependencyDisplay({
  conditionalType,
  conditionalDate,
  conditionalUserIds,
  participants = [],
  conditionsMet,
  compact = false,
  size = 'md',
  className = '',
  ...props
}: ConditionalDependencyDisplayProps) {
  const today = useTodayLocal()

  // If no conditions, return null
  if (conditionalType === 'none' || conditionalType === null) {
    return null
  }

  // Find dependent users
  const dependentUsers = conditionalUserIds
    ?.map((userId) => participants.find((p) => p.user_id === userId))
    .filter((p) => p !== undefined) || []

  // Format date
  const formattedDate = conditionalDate ? formatDate(conditionalDate.slice(0, 10)) : null

  // Check if date has passed (the named day itself has not)
  const datePassed = isOverdue(conditionalDate?.slice(0, 10), today)

  // Check if all users are confirmed
  const allUsersConfirmed = dependentUsers.length > 0 &&
    dependentUsers.every((p) => p?.confirmation_status === 'confirmed')

  // `size` is accepted; every size reads at the same size.

  // Render date condition
  const renderDateCondition = () => {
    if (!conditionalDate) return null

    return (
      <div className="flex items-start gap-2">
        <Icon name="plan" size={20} className={datePassed ? 'text-[var(--text-danger)]' : 'text-[var(--text-warn)]'} />
        <div className="flex-1">
          <div className={`text-meta text-[var(--text-secondary)]`}>
            {datePassed ? (
              <span className="text-[var(--text-danger)] font-medium">Date passed: {formattedDate}</span>
            ) : (
              <span>Will confirm by <span className="font-medium">{formattedDate}</span></span>
            )}
          </div>
          {!compact && !datePassed && (
            <div className="text-meta text-[var(--text-muted)]">
              {countOf(diffDays(today, conditionalDate.slice(0, 10)) ?? 0, 'day')} remaining
            </div>
          )}
        </div>
      </div>
    )
  }

  // Render user dependencies
  const renderUserDependencies = () => {
    if (!conditionalUserIds || conditionalUserIds.length === 0) return null

    // Convert to selections format for SelectionAvatars
    const selections = dependentUsers.map((p) => ({
      id: p!.user_id,
      user: p!.user,
    }))

    return (
      <div className="flex items-start gap-2">
        <Icon name="people" size={20} className={allUsersConfirmed ? 'text-[var(--text-success)]' : 'text-[var(--text-warn)]'} />
        <div className="flex-1">
          <div className={`text-meta text-[var(--text-secondary)] mb-2`}>
            {allUsersConfirmed ? (
              <span className="text-[var(--text-success)] font-medium">Everyone they depend on is going</span>
            ) : (
              <span>Waiting to hear from:</span>
            )}
          </div>
          {!compact && selections.length > 0 && (
            <div className="flex items-center gap-2">
              <SelectionAvatars
                selections={selections}
                maxAvatars={5}
                size={size === 'lg' ? 'md' : 'sm'}
              />
              <div className="text-meta text-[var(--text-secondary)]">
                {selections.map((s, i) => (
                  <span key={s.id}>
                    {s.user?.full_name || s.user?.email || 'Unknown'}
                    {i < selections.length - 1 && ', '}
                  </span>
                ))}
              </div>
            </div>
          )}
          {!compact && !allUsersConfirmed && dependentUsers.length > 0 && (
            <div className="text-meta text-[var(--text-muted)] mt-1">
              {dependentUsers.filter((p) => p?.confirmation_status === 'confirmed').length}/{dependentUsers.length} going
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={`space-y-3 ${className}`} {...props}>
      {/* Conditions Met Indicator (if provided) */}
      {conditionsMet !== undefined && (
        <div className={`flex items-center gap-2 text-meta`}>
          {conditionsMet ? (
            <>
              <Icon name="done" size={20} className="text-[var(--text-success)]" />
              <span className="text-[var(--text-success)] font-medium">Conditions met - ready to confirm!</span>
            </>
          ) : (
            <>
              <Icon name="clock" size={20} className="text-[var(--text-warn)]" />
              <span className="text-[var(--text-warn)] font-medium">Waiting for conditions to be met</span>
            </>
          )}
        </div>
      )}

      {/* Date Condition */}
      {(conditionalType === 'date' || conditionalType === 'both') && renderDateCondition()}

      {/* OR Divider for 'both' type */}
      {conditionalType === 'both' && (
        <div className="flex items-center gap-3">
          <div className="flex-1 h-px bg-[var(--border-default)]" />
          <span className={`text-meta text-[var(--text-muted)] font-medium`}>or</span>
          <div className="flex-1 h-px bg-[var(--border-default)]" />
        </div>
      )}

      {/* User Dependencies */}
      {(conditionalType === 'users' || conditionalType === 'both') && renderUserDependencies()}

      {/* Explanation for 'both' type */}
      {conditionalType === 'both' && !compact && (
        <div className={`text-meta text-[var(--text-muted)] italic border-l-2 border-[var(--border-default)] pl-3`}>
          Will confirm when either the date arrives or all required users confirm
        </div>
      )}
    </div>
  )
}

ConditionalDependencyDisplay.displayName = 'ConditionalDependencyDisplay'
