import { HTMLAttributes, ReactNode, useRef } from 'react'
import { BottomNav } from '../BottomNav'
import { countText, countTone } from '../countBadge'
import { OfflineBanner } from '../OfflineBanner'
import { Button, Icon } from '../../ui'

// ============================================================================
// TYPES
// ============================================================================

export interface AppShellTabItem {
  key: string
  icon: ReactNode
  label: string
  isActive?: boolean
  onClick?: () => void
  /** A number on the tab; nothing is drawn for 0 or undefined. */
  count?: number
  /** The count is red. */
  overdue?: boolean
  /** Read out instead of the label (the count in words). */
  ariaLabel?: string
}

export interface AppShellProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** The four tabs: two each side of the Add slot on a phone, and the top of the sidebar from 768px. */
  tabs: AppShellTabItem[]
  /** Entries only the desktop sidebar has room for (Organiser tools). */
  sidebarExtras?: AppShellTabItem[]
  /** Opens the Add sheet. Omit when there is nothing to add: the slot stays empty. */
  onAdd?: () => void
  /** Above the sidebar's tabs on desktop; nowhere on a phone, where the page draws its own header. */
  sidebarHeader?: ReactNode
  /** The page's own header: above the main part, so "Skip to the content" passes it. */
  header?: ReactNode
  children: ReactNode
}

// ============================================================================
// COMPONENT
// ============================================================================

/** The frame of a trip: a bottom bar on a phone, a sidebar from 768px. Pages render inside `children` unchanged. */
export function AppShell({ tabs, sidebarExtras = [], onAdd, sidebarHeader, header, children, className = '', ...props }: AppShellProps) {
  const half = Math.ceil(tabs.length / 2)
  const main = useRef<HTMLElement>(null)
  const item = (tab: AppShellTabItem) => (
    <BottomNav.Item
      key={tab.key}
      icon={tab.icon}
      label={tab.label}
      isActive={tab.isActive}
      count={tab.count}
      overdue={tab.overdue}
      aria-label={tab.ariaLabel}
      onClick={tab.onClick}
    />
  )

  return (
    <div className={`min-h-screen bg-[var(--surface-page)] md:flex ${className}`.trim()} {...props}>
      {/* First in the page, seen only when it has the focus. */}
      <div className="fixed left-2 top-2 z-toast">
        <a
          href="#content"
          onClick={(e) => {
            e.preventDefault()
            main.current?.focus()
          }}
          className="sr-only focus:not-sr-only focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-[var(--surface-sheet)] focus:px-4 focus:text-body focus:font-semibold focus:text-[var(--text-action)] focus:shadow-float focus:outline-2 focus:outline-[var(--action)]"
        >
          Skip to the content
        </a>
      </div>

      {/* App chrome: z-sticky so nothing in tab content can stack above it. */}
      <aside className="sticky top-0 z-sticky hidden h-screen shrink-0 border-r border-[var(--border-subtle)] bg-[var(--surface-bar)] md:flex md:w-60 md:flex-col lg:w-64">
        {sidebarHeader && <div className="border-b border-[var(--border-subtle)] px-3 py-3">{sidebarHeader}</div>}

        <nav aria-label="Trip sections" className="flex-1 space-y-2 overflow-y-auto px-3 py-4">
          {[...tabs, ...sidebarExtras].map((tab) => (
            <SidebarLink key={tab.key} tab={tab} />
          ))}
        </nav>

        {onAdd && (
          <div className="px-3 pb-4">
            <Button variant="secondary" fullWidth leftIcon={<Icon name="add" size={20} />} data-add="" aria-haspopup="dialog" onClick={onAdd}>
              Add
            </Button>
          </div>
        )}
      </aside>

      {/* The bar's height is kept free here, so no page needs bottom padding of its own. */}
      <div className="min-w-0 flex-1 pb-[calc(var(--nav-h)+env(safe-area-inset-bottom))] md:pb-0">
        <OfflineBanner keepRegion />
        {header}
        {/* The page's one main landmark; also where focus lands when a sheet closes and its opener is gone. */}
        <main ref={main} id="content" tabIndex={-1} className="outline-none">
          {children}
        </main>
      </div>

      <BottomNav>
        {tabs.slice(0, half).map(item)}
        {/* Always five slots, so the four tabs never shift. */}
        {onAdd ? <BottomNav.Add onClick={onAdd} /> : <BottomNav.Placeholder />}
        {tabs.slice(half).map(item)}
      </BottomNav>
    </div>
  )
}

AppShell.displayName = 'AppShell'

// ============================================================================
// INTERNAL
// ============================================================================

function SidebarLink({ tab }: { tab: AppShellTabItem }) {
  return (
    <button
      type="button"
      onClick={tab.onClick}
      aria-label={tab.ariaLabel}
      aria-current={tab.isActive ? 'page' : undefined}
      className={`flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-body focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)] ${
        tab.isActive ? 'bg-[var(--surface-sunken)] font-semibold text-[var(--text-primary)]' : 'font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-sunken)]'
      }`}
    >
      {tab.icon}
      <span className="min-w-0 flex-1 break-words text-left">{tab.label}</span>
      {!!tab.count && (
        <span aria-hidden="true" data-count="" className={`h-5 min-w-5 rounded-full px-1 text-center text-label font-semibold leading-5 ${countTone(!!tab.overdue)}`}>
          {countText(tab.count)}
        </span>
      )}
    </button>
  )
}
