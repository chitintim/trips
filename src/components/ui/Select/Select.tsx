import { SelectHTMLAttributes, forwardRef, useId } from 'react'
import { LABEL_CLASS } from '../labelClass'
import { Button } from '../Button'
import { Icon } from '../Icon'

// ============================================================================
// TYPES
// ============================================================================

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  /**
   * Label text displayed above the select
   */
  label?: string

  /**
   * Helper text displayed below the select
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
   * Size of the select
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Options for the select dropdown
   */
  options: SelectOption[]

  /**
   * Placeholder text shown when no option is selected
   */
  placeholder?: string

  /**
   * Make select full width
   */
  fullWidth?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  (
    {
      label,
      helperText,
      error,
      success,
      suggestion,
      size: _size,
      options,
      placeholder,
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
    const selectId = id || generatedId
    const errorId = `${selectId}-error`
    const helperId = `${selectId}-helper`

    const hasError = !!error
    const hasSuccess = success && !hasError

    const baseStyles = `
      block
      w-full
      rounded-control
      border
      bg-[var(--surface-raised)]
      text-body
      text-[var(--text-primary)]
      transition-colors duration-150
      focus:outline-2 focus:-outline-offset-1 focus:outline-[var(--action)]
      disabled:cursor-not-allowed disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)]
      appearance-none
      bg-no-repeat
      cursor-pointer
    `

    // Every size is 48px high with 16px text; `size` is still accepted.
    const sizeStyles = 'h-12 pl-3 pr-[40px]'

    const stateStyles = hasError ? 'border-[var(--text-danger)]' : hasSuccess ? 'border-[var(--text-success)]' : 'border-[var(--border-control)]'

    const selectClasses = `
      ${baseStyles}
      ${sizeStyles}
      ${stateStyles}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    return (
      <div className={fullWidth ? 'w-full' : 'w-auto'}>
        {label && (
          <label
            htmlFor={selectId}
            className={`mb-1 block ${LABEL_CLASS}`}
          >
            {label}
          </label>
        )}

        <div className="relative">
          <select
            ref={ref}
            id={selectId}
            required={required}
            disabled={disabled}
            className={selectClasses}
            aria-invalid={hasError}
            aria-describedby={
              hasError ? errorId : helperText ? helperId : undefined
            }
            {...props}
          >
            {placeholder && (
              <option value="" disabled>
                {placeholder}
              </option>
            )}

            {options.map((option) => (
              <option
                key={option.value}
                value={option.value}
                disabled={option.disabled}
              >
                {option.label}
              </option>
            ))}
          </select>

          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true">
            <Icon name="down" size={20} />
          </span>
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

Select.displayName = 'Select'
