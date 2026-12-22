import { HTMLAttributes, forwardRef } from 'react'

// ============================================================================
// TYPES
// ============================================================================

export interface SpinnerProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Size of the spinner
   */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl'

  /**
   * Color variant
   */
  variant?: 'primary' | 'secondary' | 'white' | 'neutral'

  /**
   * Optional label for accessibility
   */
  label?: string
}

// ============================================================================
// COMPONENT
// ============================================================================

const sizeStyles = {
  xs: 'w-3 h-3 border-2',
  sm: 'w-4 h-4 border-2',
  md: 'w-6 h-6 border-2',
  lg: 'w-8 h-8 border-[3px]',
  xl: 'w-12 h-12 border-4',
}

const variantStyles = {
  primary: 'border-[var(--border-default)] border-t-[var(--action)]',
  secondary: 'border-[var(--border-default)] border-t-[var(--text-warn)]',
  // For use on a filled button: takes the colour of the words around it.
  white: 'border-[color-mix(in_srgb,currentColor_30%,transparent)] border-t-[currentColor]',
  neutral: 'border-[var(--border-subtle)] border-t-[var(--text-secondary)]',
}

export const Spinner = forwardRef<HTMLDivElement, SpinnerProps>(
  (
    {
      size = 'md',
      variant = 'primary',
      label = 'Loading...',
      className = '',
      ...props
    },
    ref
  ) => {
    return (
      <div
        ref={ref}
        role="status"
        aria-label={label}
        className={`inline-flex items-center justify-center ${className}`}
        {...props}
      >
        <span
          className={`inline-block rounded-full animate-spin ${sizeStyles[size]} ${variantStyles[variant]}`}
          aria-hidden="true"
        />
        <span className="sr-only">{label}</span>
      </div>
    )
  }
)

Spinner.displayName = 'Spinner'
