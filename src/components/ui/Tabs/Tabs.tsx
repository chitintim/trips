import { HTMLAttributes, createContext, useContext, forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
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
  /** Below 768px every tab is shown, as chips on as many lines as it takes, instead of a strip that hides some. */
  wrap?: boolean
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

/** How much of an edge fades while there are tabs beyond it. */
const FADE = 24

const fadeMask = (left: boolean, right: boolean) =>
  left || right
    ? `linear-gradient(to right, ${left ? `transparent, black ${FADE}px` : 'black, black'}, ${right ? `black calc(100% - ${FADE}px), transparent` : 'black'})`
    : undefined

const TabsList = forwardRef<HTMLDivElement, TabsListProps>(
  ({ scrollable = true, wrap = false, className = '', children, onScroll, style, ...props }, ref) => {
    const { value } = useTabsContext()
    const listRef = useRef<HTMLDivElement>(null)
    useImperativeHandle(ref, () => listRef.current as HTMLDivElement)
    const [more, setMore] = useState({ left: false, right: false })
    const mounted = useRef(false)

    const measure = useCallback(() => {
      const list = listRef.current
      if (!list) return
      const left = list.scrollLeft > 1
      const right = list.scrollLeft + list.clientWidth < list.scrollWidth - 1
      setMore((was) => (was.left === left && was.right === right ? was : { left, right }))
    }, [])

    // The chosen tab comes into view, clear of the fade. Only the strip moves, never the page.
    useLayoutEffect(() => {
      const list = listRef.current
      const tab = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      if (!list || !tab) return
      const box = list.getBoundingClientRect()
      const own = tab.getBoundingClientRect()
      const before = own.left - box.left - FADE
      const after = own.right - box.right + FADE
      const by = before < 0 ? before : after > 0 ? Math.min(after, before) : 0
      const smooth = mounted.current && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      mounted.current = true
      const left = Math.max(0, list.scrollLeft + by)
      if (left !== list.scrollLeft) list.scrollTo?.({ left, behavior: smooth ? 'smooth' : 'auto' })
    }, [value])

    // After every render (a label may arrive late), and whenever the strip changes size.
    useEffect(measure)
    useEffect(() => {
      const list = listRef.current
      if (!list || typeof ResizeObserver === 'undefined') return
      const observer = new ResizeObserver(measure)
      observer.observe(list)
      list.querySelectorAll('[role="tab"]').forEach((tab) => observer.observe(tab))
      return () => observer.disconnect()
    }, [measure])

    const mask = scrollable && !wrap ? fadeMask(more.left, more.right) : undefined

    return (
      <div
        ref={listRef}
        role="tablist"
        data-wrap={wrap ? '' : undefined}
        onKeyDown={onTablistKeyDown}
        onScroll={(e) => {
          measure()
          onScroll?.(e)
        }}
        style={{ maskImage: mask, WebkitMaskImage: mask, ...style }}
        className={`
          flex items-center border-[var(--border-subtle)]
          ${wrap ? 'flex-wrap gap-2 py-2 md:flex-nowrap md:gap-1 md:border-b md:py-0' : 'gap-1 border-b'}
          ${scrollable && !wrap ? 'overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : ''}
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
          max-md:in-data-wrap:rounded-full max-md:in-data-wrap:border ${isActive ? 'max-md:in-data-wrap:border-[var(--action)] max-md:in-data-wrap:bg-[var(--action-soft)]' : 'max-md:in-data-wrap:border-[var(--border-default)] max-md:in-data-wrap:bg-[var(--surface-raised)]'}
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
          className={`max-md:in-data-wrap:hidden absolute left-2 right-2 -bottom-px h-0.5 rounded-full transition-colors duration-150 ${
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
