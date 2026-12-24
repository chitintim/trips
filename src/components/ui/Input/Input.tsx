import { InputHTMLAttributes, forwardRef, useId, useState } from 'react'
import { LABEL_CLASS } from '../labelClass'
import { Button } from '../Button'
import { inputHints } from './inputHints'
import { DATE_LIKE_INPUT_CLASSES, INPUT_WRAPPER_CLASSES, emptyDateHint, isDateLikeType } from './inputClasses'

// ============================================================================
// TYPES
// ============================================================================

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  /**
   * Label text displayed above the input
   */
  label?: string

  /**
   * Helper text displayed below the input
   */
  helperText?: string

  /**
   * Error message (also sets error state styling)
   */
  error?: string

  /** An offer that fills the box in: a quiet button under it. */
  suggestion?: { label: string; onClick: () => void }

  /**
   * Success state styling
   */
  success?: boolean

  /**
   * Size of the input
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Icon or element to display on the left side
   */
  leftAddon?: React.ReactNode

  /**
   * Icon or element to display on the right side
   */
  rightAddon?: React.ReactNode

  /**
   * Make input full width
   */
  fullWidth?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      label,
      helperText,
      error,
      success,
      suggestion,
      size: _size,
      leftAddon,
      rightAddon,
      fullWidth = true,
      required,
      disabled,
      className = '',
      id,
      ...props
    },
    ref
  ) => {
    const generatedId = useId()
    const inputId = id || generatedId
    const errorId = `${inputId}-error`
    const helperId = `${inputId}-helper`

    const hasError = !!error
    const hasSuccess = success && !hasError

    // A date or time box with nothing in it says "Add a date" in the muted colour. An uncontrolled one is followed by hand.
    const dateLike = isDateLikeType(props.type)
    const [typed, setTyped] = useState(String(props.defaultValue ?? ''))
    const empty = dateLike && String(props.value ?? typed) === ''

    const baseStyles = `
      ${dateLike ? '' : 'block'}
      w-full
      rounded-control
      border
      bg-[var(--surface-raised)]
      text-body
      text-[var(--text-primary)]
      transition-colors duration-150
      placeholder:text-[var(--text-muted)]
      focus:outline-2 focus:-outline-offset-1 focus:outline-[var(--action)]
      disabled:cursor-not-allowed disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)]
    `

    // Every size is 48px high with 16px text; `size` is still accepted.
    const sizeStyles = 'h-12 px-3'
    const addonPaddingStyles = { left: 'pl-[40px]', right: 'pr-[48px]' }

    const stateStyles = hasError ? 'border-[var(--text-danger)]' : hasSuccess ? 'border-[var(--text-success)]' : 'border-[var(--border-control)]'

    const inputClasses = `
      ${baseStyles}
      ${sizeStyles}
      ${leftAddon ? addonPaddingStyles.left : ''}
      ${rightAddon ? addonPaddingStyles.right : ''}
      ${dateLike ? DATE_LIKE_INPUT_CLASSES : ''}
      ${empty ? 'text-[var(--text-muted)]!' : ''}
      ${stateStyles}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    const addonBaseStyles = 'absolute top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-body text-[var(--text-muted)]'

    return (
      <div className={`${fullWidth ? 'w-full' : 'w-auto'} ${INPUT_WRAPPER_CLASSES}`}>
        {label && (
          <label
            htmlFor={inputId}
            className={`mb-1 block ${LABEL_CLASS}`}
          >
            {label}
          </label>
        )}

        <div className="group relative min-w-0">
          {leftAddon && (
            <div
              className={`${addonBaseStyles} left-3`}
              aria-hidden="true"
            >
              {leftAddon}
            </div>
          )}

          <input
            ref={ref}
            id={inputId}
            required={required}
            disabled={disabled}
            className={inputClasses}
            aria-describedby={
              hasError ? errorId : helperText ? helperId : undefined
            }
            {...inputHints(props)}
            {...props}
            // After the caller's own: an error on screen is always said.
            aria-invalid={hasError || props['aria-invalid'] || false}
            data-empty={empty || undefined}
            onChange={(e) => {
              if (dateLike) setTyped(e.target.value)
              props.onChange?.(e)
            }}
          />

          {/* Hidden by CSS on focus, not by state: WebKit does not always send a focus event for a date box, and keeps a sibling's :focus style. */}
          {empty && (
            <span aria-hidden="true" data-date-hint="" className={`group-focus-within:hidden pointer-events-none absolute inset-y-0 flex items-center text-body text-[var(--text-muted)] ${leftAddon ? 'left-[41px]' : 'left-[13px]'}`}>
              {emptyDateHint(props.type)}
            </span>
          )}

          {rightAddon && (
            <div
              className={`${addonBaseStyles} right-3`}
              aria-hidden="true"
            >
              {rightAddon}
            </div>
          )}
        </div>

        {hasError && (
          <p id={errorId} className="mt-1 text-meta text-[var(--text-danger)]" role="alert">
            {error}
          </p>
        )}

        {!hasError && helperText && (
          <p id={helperId} className="mt-1 text-meta text-[var(--text-muted)]">
            {helperText}
          </p>
        )}

        {suggestion && (
          <Button variant="quiet" size="sm" className="mt-2 max-w-full" disabled={disabled} onClick={suggestion.onClick}>
            {suggestion.label}
          </Button>
        )}
      </div>
    )
  }
)

Input.displayName = 'Input'
