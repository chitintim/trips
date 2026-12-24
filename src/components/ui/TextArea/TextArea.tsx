import { TextareaHTMLAttributes, forwardRef, useId } from 'react'
import { LABEL_CLASS } from '../labelClass'

// ============================================================================
// TYPES
// ============================================================================

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /**
   * Label text displayed above the textarea
   */
  label?: string

  /**
   * Helper text displayed below the textarea
   */
  helperText?: string

  /**
   * Error message (also sets error state styling)
   */
  error?: string

  /**
   * Success state styling
   */
  success?: boolean

  /**
   * Make textarea full width
   */
  fullWidth?: boolean

  /**
   * Show character count (requires maxLength prop)
   */
  showCount?: boolean
}

// ============================================================================
// COMPONENT
// ============================================================================

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  (
    {
      label,
      helperText,
      error,
      success,
      fullWidth = true,
      showCount = false,
      required,
      disabled,
      className = '',
      id,
      rows = 4,
      maxLength,
      value,
      ...props
    },
    ref
  ) => {
    const generatedId = useId()
    const textareaId = id || generatedId
    const errorId = `${textareaId}-error`
    const helperId = `${textareaId}-helper`

    const hasError = !!error
    const hasSuccess = success && !hasError

    const currentLength = value ? String(value).length : 0
    const shouldShowCount = showCount && maxLength

    const baseStyles = `
      block
      w-full
      rounded-control
      border
      bg-[var(--surface-raised)]
      text-body
      text-[var(--text-primary)]
      px-3
      py-3
      transition-colors duration-150
      placeholder:text-[var(--text-muted)]
      focus:outline-2 focus:-outline-offset-1 focus:outline-[var(--action)]
      disabled:cursor-not-allowed disabled:bg-[var(--surface-sunken)] disabled:text-[var(--text-secondary)]
      resize-y
    `

    const stateStyles = hasError ? 'border-[var(--text-danger)]' : hasSuccess ? 'border-[var(--text-success)]' : 'border-[var(--border-control)]'

    const textareaClasses = `
      ${baseStyles}
      ${stateStyles}
      ${className}
    `.trim().replace(/\s+/g, ' ')

    return (
      <div className={fullWidth ? 'w-full' : 'w-auto'}>
        {label && (
          <label
            htmlFor={textareaId}
            className={`mb-1 block ${LABEL_CLASS}`}
          >
            {label}
          </label>
        )}

        <textarea
          ref={ref}
          id={textareaId}
          required={required}
          disabled={disabled}
          rows={rows}
          maxLength={maxLength}
          value={value}
          className={textareaClasses}
          aria-describedby={
            hasError ? errorId : helperText ? helperId : undefined
          }
          {...props}
          // After the caller's own: an error on screen is always said.
          aria-invalid={hasError || props['aria-invalid'] || false}
        />

        {shouldShowCount && (
          <div className="mt-1 text-right">
            <span
              className={`text-meta ${
                maxLength && currentLength > maxLength * 0.9
                  ? 'text-[var(--text-warn)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {currentLength} / {maxLength}
            </span>
          </div>
        )}

        {hasError && (
          <p id={errorId} className="mt-1 text-meta text-[var(--text-danger)]" role="alert">
            {error}
          </p>
        )}

        {!hasError && !shouldShowCount && helperText && (
          <p id={helperId} className="mt-1 text-meta text-[var(--text-muted)]">
            {helperText}
          </p>
        )}
      </div>
    )
  }
)

TextArea.displayName = 'TextArea'
