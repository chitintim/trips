import { HTMLAttributes, ButtonHTMLAttributes, forwardRef, type ReactNode } from 'react'
import { Icon } from '../../ui'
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

// Everything in the bar is sized in px: the bar does not grow with the text (review 142, 4.2). 12 + 24 + 4 + 16 = 56px in its 64.
const SLOT =
  'relative flex min-w-0 flex-col items-center justify-center gap-[4px] rounded-control focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]'

/** The one place text stops growing: five words must share a narrow phone, and each page's heading repeats its word at full size. */
const LABEL_CAP = 'whitespace-nowrap text-[length:min(0.75rem,3.6vw,14px)] leading-[16px]'
const ICON_BOX = 'inline-flex h-[24px] w-[36px] items-center justify-center rounded-full'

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
    <div className="grid h-full grid-cols-5 gap-[8px] px-[8px] pt-[12px]">{children}</div>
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
      <span data-nav-icon="" className={`${ICON_BOX} ${isActive ? 'bg-[var(--action-soft)] text-[var(--text-action)]' : ''}`}>
        {icon}
      </span>
      {!!count && (
        <span aria-hidden="true" data-count="" className={`absolute left-[calc(50%+6px)] top-[4px] h-[20px] min-w-[20px] rounded-full px-[4px] text-center text-[length:min(0.75rem,12px)] font-semibold leading-[20px] ${countTone(overdue)}`}>
          {countText(count)}
        </span>
      )}
      <span data-nav-label="" className={LABEL_CAP}>{label}</span>
    </button>
  )
)
BottomNavItem.displayName = 'BottomNav.Item'

/** The middle slot: always "Add", always the same sheet. It opens without signal too: the sheet says which rows need it. */
const BottomNavAdd = forwardRef<HTMLButtonElement, BottomNavAddProps>(({ className = '', ...props }, ref) => (
  <button ref={ref} type="button" data-add="" aria-haspopup="dialog" className={`${SLOT} font-medium text-[var(--text-secondary)] ${className}`.trim()} {...props}>
    <span aria-hidden="true" data-nav-icon="" className={`${ICON_BOX} border border-[var(--border-control)]`}>
      <Icon name="add" size={20} />
    </span>
    <span data-nav-label="" className={LABEL_CAP}>Add</span>
  </button>
))
BottomNavAdd.displayName = 'BottomNav.Add'

/** Keeps the bar at five slots when there is nothing to add, so the tabs do not move. */
const BottomNavPlaceholder = () => <div aria-hidden="true" data-nav-placeholder="" />
BottomNavPlaceholder.displayName = 'BottomNav.Placeholder'

export const BottomNav = Object.assign(BottomNavRoot, {
  Item: BottomNavItem,
  Add: BottomNavAdd,
  Placeholder: BottomNavPlaceholder,
})
