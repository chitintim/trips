import { forwardRef } from 'react'
import { Button, IconButton } from '../../ui'

export interface TripHeaderProps {
  /** The trip's whole name. The header shows one line of it; the trip menu is headed with all of it. */
  name: string
  /** The trip's dates and how far off they are, under the name. Left out on Today, which says it already. */
  subline?: string
  onBack: () => void
  /** Opens the assistant; omit when it cannot be used (switched off, archived). */
  onAsk?: () => void
  menuOpen: boolean
  onMenu: () => void
}

/** The one sticky header of a trip: back, name, Ask, menu. From 768px Back is in the sidebar. */
export const TripHeader = forwardRef<HTMLElement, TripHeaderProps>(({ name, subline, onBack, onAsk, menuOpen, onMenu }, ref) => (
  <header ref={ref} data-trip-header="" className="sticky top-0 z-sticky border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-safe">
    <div className="mx-auto flex min-h-14 items-center px-1 md:max-w-[44rem] md:px-4">
      <IconButton icon="back" label="Back to your trips" onClick={onBack} className="md:hidden" />
      <div className="min-w-0 flex-1 py-2">
        {/* design-ok: the one place text may be cut; the trip menu is headed with all of it */}
        <h1 data-trip-title="" className="truncate text-body font-semibold leading-5 text-[var(--text-primary)]">{name}</h1>
        {subline && <p className="text-pretty break-words text-meta text-[var(--text-muted)]">{subline}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {onAsk && (
          <Button variant="quiet" size="sm" className="min-w-11 !px-2" aria-label="Ask the assistant" onClick={onAsk}>
            Ask
          </Button>
        )}
        <IconButton icon="more" label={`Trip menu, ${name}`} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={onMenu} />
      </div>
    </div>
  </header>
))
TripHeader.displayName = 'TripHeader'
