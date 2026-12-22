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
 * Mobile-first: labels collapse to "current step only" below `sm:` so the
 * rail stays compact on narrow phones, and expand to all labels at `sm:` and
 * up.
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

  return (
    <div role="group" aria-label="Progress" className={`flex items-start w-full ${className}`.trim()} {...props}>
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
          // min-w-0 lets a long current label compress instead of pushing the row past a narrow screen.
          <div key={step.key} className={`flex items-start min-w-0 ${isLast ? '' : 'flex-1'}`}>
            <div className="flex min-w-0 flex-col items-center">
              <StepButtonOrDiv
                type={isTappable ? 'button' : undefined}
                onClick={isTappable ? () => onStepClick(index) : undefined}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`${step.label}${isCompleted ? ' (completed)' : isCurrent ? ' (current)' : ''}`}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--action)] ${isTappable ? 'cursor-pointer' : 'cursor-default'}`}
              >
                <span className={dotClasses}>{isCompleted ? <Icon name="check" size={20} /> : index + 1}</span>
              </StepButtonOrDiv>

              <span
                className={`max-w-full break-words text-center text-meta font-medium ${isCurrent ? 'block text-[var(--text-primary)]' : 'hidden text-[var(--text-muted)] sm:block'}`}
              >
                {step.label}
              </span>
            </div>

            {!isLast && <div aria-hidden="true" className={`mx-1 mt-[21px] h-[2px] flex-1 rounded-full ${index < currentIndex ? 'bg-[var(--action)]' : 'bg-[var(--border-subtle)]'}`} />}
          </div>
        )
      })}
    </div>
  )
}

Stepper.displayName = 'Stepper'
