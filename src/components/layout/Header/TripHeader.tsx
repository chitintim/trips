import { forwardRef } from 'react'
import { Button, IconButton } from '../../ui'
import { MetaText } from '../../ui/MetaText'

export interface TripHeaderProps {
  /** The trip's whole name. The header shows one line of it (two where there is no subline); the trip menu is headed with all of it. */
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
    {/* pb-1 lifts the buttons so that they stand 8px above the edge content passes under, with the bar still 56px. */}
    <div className="mx-auto flex min-h-14 items-center px-1 pb-1 md:max-w-[44rem] md:px-4">
      <IconButton icon="back" label="Back to your trips" onClick={onBack} className="md:hidden" />
      <div className="relative flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1">
        {/* design-ok: the one place text may be cut; the trip menu is headed with all of it */}
        <h1 data-trip-title="" title={name} className={`${subline ? 'truncate' : 'line-clamp-2 break-words'} text-body font-semibold leading-5 text-[var(--text-primary)]`}>{name}</h1>
        {subline && <p className="text-pretty break-words text-meta text-[var(--text-muted)]"><MetaText text={subline} /></p>}
        {/* Tapping the name opens the menu, which shows all of it. Laid over the words, 8px in from the buttons on each side. */}
        <button
          type="button"
          aria-label={name}
          title={name}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={onMenu}
          className="absolute left-2 right-2 top-1/2 h-11 -translate-y-1/2 rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]"
        />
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
