import { HTMLAttributes, createContext, useContext, forwardRef, useId } from 'react'
import { onTablistKeyDown } from '../SegmentedControl/tablistKeys'

// ============================================================================
// CONTEXT
// ============================================================================

interface TabsContextValue {
  value: string
  onChange: (value: string) => void
  /** Prefix for the tab / panel ids that link each tab to its panel. */
  baseId: string
}

const safeId = (v: string) => v.replace(/[^a-zA-Z0-9_-]/g, '_')
const tabDomId = (base: string, v: string) => `${base}-tab-${safeId(v)}`
const panelDomId = (base: string, v: string) => `${base}-panel-${safeId(v)}`

const TabsContext = createContext<TabsContextValue | null>(null)

function useTabsContext() {
  const ctx = useContext(TabsContext)
  if (!ctx) throw new Error('Tabs.Tab / Tabs.List must be used within <Tabs>')
  return ctx
}

// ============================================================================
// TYPES
// ============================================================================

export interface TabsProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  /**
   * Currently active tab value
   */
  value: string

  /**
   * Called when the active tab changes
   */
  onChange: (value: string) => void
}

export interface TabsListProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Allow horizontal scroll + hide scrollbar (for many tabs on mobile)
   */
  scrollable?: boolean
}

export interface TabProps extends Omit<HTMLAttributes<HTMLButtonElement>, 'value'> {
  value: string
  disabled?: boolean
}

// ============================================================================
// COMPONENTS
// ============================================================================

const TabsRoot = forwardRef<HTMLDivElement, TabsProps>(
  ({ value, onChange, className = '', children, ...props }, ref) => {
    const baseId = useId()
    return (
      <TabsContext.Provider value={{ value, onChange, baseId }}>
        <div ref={ref} className={className} {...props}>
          {children}
        </div>
      </TabsContext.Provider>
    )
  }
)
TabsRoot.displayName = 'Tabs'

const TabsList = forwardRef<HTMLDivElement, TabsListProps>(
  ({ scrollable = true, className = '', children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        role="tablist"
        onKeyDown={onTablistKeyDown}
        className={`
          flex items-center gap-1 border-b border-[var(--border-subtle)]
          ${scrollable ? 'overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}
          ${className}
        `.trim().replace(/\s+/g, ' ')}
        {...props}
      >
        {children}
      </div>
    )
  }
)
TabsList.displayName = 'Tabs.List'

const Tab = forwardRef<HTMLButtonElement, TabProps>(
  ({ value, disabled, className = '', children, ...props }, ref) => {
    const { value: activeValue, onChange, baseId } = useTabsContext()
    const isActive = activeValue === value

    return (
      <button
        ref={ref}
        type="button"
        role="tab"
        id={tabDomId(baseId, value)}
        aria-selected={isActive}
        aria-controls={isActive ? panelDomId(baseId, value) : undefined}
        tabIndex={isActive ? 0 : -1}
        disabled={disabled}
        onClick={() => onChange(value)}
        className={`
          relative shrink-0 min-h-11 px-3 py-2 text-body font-medium whitespace-nowrap
          transition-colors duration-150
          focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]
          disabled:opacity-40 disabled:cursor-not-allowed
          ${isActive
            ? 'text-[var(--text-action)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }
          ${className}
        `.trim().replace(/\s+/g, ' ')}
        {...props}
      >
        {children}
        <span
          className={`absolute left-2 right-2 -bottom-px h-0.5 rounded-full transition-colors duration-150 ${
            isActive ? 'bg-[var(--action)]' : 'bg-transparent'
          }`}
          aria-hidden="true"
        />
      </button>
    )
  }
)
Tab.displayName = 'Tabs.Tab'

export interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  value: string
}

function TabPanel({ value, className = '', children, ...props }: TabPanelProps) {
  const { value: activeValue, baseId } = useTabsContext()
  if (activeValue !== value) return null

  return (
    <div
      role="tabpanel"
      id={panelDomId(baseId, value)}
      aria-labelledby={tabDomId(baseId, value)}
      className={className}
      {...props}
    >
      {children}
    </div>
  )
}
TabPanel.displayName = 'Tabs.Panel'

// ============================================================================
// EXPORTS
// ============================================================================

export const Tabs = Object.assign(TabsRoot, {
  List: TabsList,
  Tab,
  Panel: TabPanel,
})
