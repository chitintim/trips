import { MetaText } from '../MetaText'
import { HTMLAttributes } from 'react'
import { Icon } from '../Icon'

// ============================================================================
// TYPES
// ============================================================================

export interface StepperStep {
  key: string
  label: string
}

export interface StepperProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onClick'> {
  steps: StepperStep[]
  /** Current step, matched against `step.key` or the step's index. */
  current: string | number
  /** Called with the step's index when a completed (or current) step is clicked. Omit to make the stepper non-interactive. */
  onStepClick?: (index: number) => void
  size?: 'sm' | 'md'
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Horizontal step-dots + labels for multi-step flows (Form & Flow Standard,
 * UPGRADE_MASTER_PLAN.md §5.3). Completed steps are filled and
 * tappable when `onStepClick` is given (so users can go back without losing
 * data); the current step is emphasized; upcoming steps are muted.
 *
 * Below `sm:` the current step is named under the dots ("Step 1 of 3 · Invitation"); from `sm:` up every label stands under its dot.
 */
export function Stepper({
  steps,
  current,
  onStepClick,
  size = 'md',
  className = '',
  ...props
}: StepperProps) {
  const currentIndex =
    typeof current === 'number' ? current : steps.findIndex((s) => s.key === current)

  const shown = steps[currentIndex]

  return (
    <div role="group" aria-label="Progress" className={`w-full ${className}`.trim()} {...props}>
      {/* A phone: dots with equal lines between them, the words under, on the left. From sm: equal columns, each label under its dot. */}
      <div className="flex items-start">
        {steps.map((step, index) => {
          const isCompleted = index < currentIndex
          const isCurrent = index === currentIndex
          const isTappable = !!onStepClick && (isCompleted || isCurrent)
          const isLast = index === steps.length - 1

          // The dot is drawn inside a 44px box, which is the target when the step can be tapped.
          const dotClasses = `flex shrink-0 items-center justify-center rounded-full text-label font-semibold ${size === 'sm' ? 'h-6 w-6' : 'h-8 w-8'} ${
            isCompleted || isCurrent ? 'bg-[var(--action)] text-[var(--on-action)]' : 'bg-[var(--surface-sunken)] text-[var(--text-muted)]'
          } ${isCurrent ? 'ring-2 ring-offset-2 ring-offset-[var(--surface-sheet)] ring-[var(--action)]' : ''}`

          const StepButtonOrDiv = isTappable ? 'button' : 'div'

          return (
            <div key={step.key} className={`relative flex min-w-0 items-start ${isLast ? '' : 'flex-1'} sm:flex-1 sm:basis-0 sm:flex-col sm:items-center`}>
              <StepButtonOrDiv
                type={isTappable ? 'button' : undefined}
                onClick={isTappable ? () => onStepClick(index) : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`${step.label}${isCompleted ? ' (completed)' : isCurrent ? ' (current)' : ''}`}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--action)] ${isTappable ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className={dotClasses}>{isCompleted ? <Icon name="check" size={20} /> : index + 1}</span>
              </StepButtonOrDiv>

              <span className={`hidden max-w-full break-words text-center text-meta font-medium sm:block ${isCurrent ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`}>
                {step.label}
              </span>

              {!isLast && (
                <div
                  aria-hidden="true"
                  data-step-line=""
                  className={`mx-1 mt-[21px] h-[2px] flex-1 rounded-full sm:absolute sm:top-0 sm:right-[calc(-50%+1.625rem)] sm:left-[calc(50%+1.625rem)] sm:mx-0 ${index < currentIndex ? 'bg-[var(--action)]' : 'bg-[var(--border-subtle)]'}`}
                />
              )}
            </div>
          )
        })}
      </div>
      {shown && (
        <p className="mt-1 text-meta font-medium text-[var(--text-primary)] sm:hidden">
          <MetaText text={`Step ${currentIndex + 1} of ${steps.length} · ${shown.label}`} />
        </p>
      )}
    </div>
  )
}

Stepper.displayName = 'Stepper'
