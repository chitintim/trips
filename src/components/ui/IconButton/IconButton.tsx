import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { Icon, type IconName } from '../Icon'
import { DISABLED_LOOK } from '../blocked'

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  icon: IconName
  /** What it does, in words. Required: the drawing is not enough. */
  label: string
  tone?: 'default' | 'danger'
}

/** A button that is only an icon: 44 x 44. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(({ icon, label, tone = 'default', className = '', ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    aria-label={label}
    className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-control ${tone === 'danger' ? 'text-[var(--text-danger)]' : 'text-[var(--text-secondary)]'} hover:bg-[var(--surface-sunken)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)] ${DISABLED_LOOK} ${className}`.trim()}
    {...props}
  >
    <Icon name={icon} />
  </button>
))
IconButton.displayName = 'IconButton'
