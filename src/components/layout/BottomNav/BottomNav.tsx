import { HTMLAttributes, ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react'
import { Icon } from '../../ui'
import { useOnline } from '../../../lib/useOnline'
import { countText, countTone } from '../countBadge'

// ============================================================================
// TYPES
// ============================================================================

export interface BottomNavProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode
}

export interface BottomNavItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode
  label: string
  isActive?: boolean
  /** A number on the icon; nothing is drawn for 0 or undefined. */
  count?: number
  /** The count is red: something in it is overdue. */
  overdue?: boolean
}

export type BottomNavAddProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>

const SLOT =
  'relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-control text-label focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]'

// ============================================================================
// COMPONENT
// ============================================================================

/** The phone's bottom bar: five equal slots, solid, its height `--nav-h` plus the home bar's safe area. */
const BottomNavRoot = forwardRef<HTMLElement, BottomNavProps>(({ children, className = '', ...props }, ref) => (
  <nav
    ref={ref}
    aria-label="Trip sections"
    className={`fixed inset-x-0 bottom-0 z-sticky h-[calc(var(--nav-h)+env(safe-area-inset-bottom))] border-t border-[var(--border-subtle)] bg-[var(--surface-bar)] pb-safe md:hidden ${className}`.trim()}
    {...props}
  >
    <div className="grid h-full grid-cols-5 gap-2 px-2 pt-2">{children}</div>
  </nav>
))
BottomNavRoot.displayName = 'BottomNav'

const BottomNavItem = forwardRef<HTMLButtonElement, BottomNavItemProps>(
  ({ icon, label, isActive = false, count, overdue = false, className = '', ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      className={`${SLOT} ${isActive ? 'font-semibold text-[var(--text-primary)]' : 'font-medium text-[var(--text-secondary)]'} ${className}`.trim()}
      aria-current={isActive ? 'page' : undefined}
      {...props}
    >
      <span data-nav-icon="" className={`inline-flex h-6 w-9 items-center justify-center rounded-full ${isActive ? 'bg-[var(--action-soft)] text-[var(--text-action)]' : ''}`}>
        {icon}
      </span>
      {!!count && (
        <span aria-hidden="true" data-count="" className={`absolute left-[calc(50%+6px)] top-1 h-5 min-w-5 rounded-full px-1 text-center text-label font-semibold leading-5 ${countTone(overdue)}`}>
          {countText(count)}
        </span>
      )}
      <span>{label}</span>
    </button>
  )
)
BottomNavItem.displayName = 'BottomNav.Item'

/** The middle slot: always "Add", always the same sheet. */
const BottomNavAdd = forwardRef<HTMLButtonElement, BottomNavAddProps>(({ className = '', onClick, ...props }, ref) => {
  const online = useOnline()
  return (
    <button
      ref={ref}
      type="button"
      data-add=""
      data-write=""
      aria-haspopup="dialog"
      aria-disabled={!online || undefined}
      onClick={online ? onClick : undefined}
      className={`${SLOT} font-medium text-[var(--text-secondary)] aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${className}`.trim()}
      {...props}
    >
      <span aria-hidden="true" data-nav-icon="" className="inline-flex h-6 w-9 items-center justify-center rounded-full border border-[var(--border-control)]">
        <Icon name="add" size={20} />
      </span>
      <span>Add</span>
    </button>
  )
})
BottomNavAdd.displayName = 'BottomNav.Add'

/** Keeps the bar at five slots when there is nothing to add, so the tabs do not move. */
const BottomNavPlaceholder = () => <div aria-hidden="true" data-nav-placeholder="" />
BottomNavPlaceholder.displayName = 'BottomNav.Placeholder'

export const BottomNav = Object.assign(BottomNavRoot, {
  Item: BottomNavItem,
  Add: BottomNavAdd,
  Placeholder: BottomNavPlaceholder,
})
