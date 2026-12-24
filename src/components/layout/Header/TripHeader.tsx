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
  /** False when the header is too tall to be kept on screen (large text): it then scrolls away with the page. */
  sticky?: boolean
}

/**
 * When the name would have less than 8em, it and the dates take a full-width line of their own above the buttons. The widths are the
 * header row's, in em of the text size: buttons (Back, Ask, menu, the gaps) take about 9.5em with Ask and 6.5em without.
 */
const STACK = {
  withAsk: {
    row: '@max-[17.5em]:flex-wrap @max-[17.5em]:pb-2',
    block: '@max-[17.5em]:order-first @max-[17.5em]:basis-full @max-[17.5em]:min-h-[44px] @max-[17.5em]:px-[12px] @max-[17.5em]:py-0 @max-[17.5em]:mb-2',
    name: '@max-[17.5em]:line-clamp-none @max-[17.5em]:overflow-visible @max-[17.5em]:whitespace-normal',
    end: '@max-[17.5em]:ml-auto',
    tap: '@max-[17.5em]:h-full',
  },
  noAsk: {
    row: '@max-[14.5em]:flex-wrap @max-[14.5em]:pb-2',
    block: '@max-[14.5em]:order-first @max-[14.5em]:basis-full @max-[14.5em]:min-h-[44px] @max-[14.5em]:px-[12px] @max-[14.5em]:py-0 @max-[14.5em]:mb-2',
    name: '@max-[14.5em]:line-clamp-none @max-[14.5em]:overflow-visible @max-[14.5em]:whitespace-normal',
    end: '@max-[14.5em]:ml-auto',
    tap: '@max-[14.5em]:h-full',
  },
}

/** The one sticky header of a trip: back, name, Ask, menu. From 768px Back is in the sidebar. */
export const TripHeader = forwardRef<HTMLElement, TripHeaderProps>(({ name, subline, onBack, onAsk, menuOpen, onMenu, sticky = true }, ref) => {
  const stack = onAsk ? STACK.withAsk : STACK.noAsk
  return (
  <header ref={ref} data-trip-header="" className={`${sticky ? 'sticky top-0 z-sticky' : 'relative'} @container border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-safe`}>
    {/* pb-1 lifts the buttons so that they stand 8px above the edge content passes under, with the bar still 56px. */}
    <div className={`mx-auto flex min-h-14 items-center px-1 pb-1 md:max-w-[44rem] md:px-4 ${stack.row}`}>
      <IconButton icon="back" label="Back to your trips" onClick={onBack} className="md:hidden" />
      <div data-trip-name="" className={`relative flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1 ${stack.block}`}> {/* design-ok: the name's own button lies over it, not beside another target */}
        {/* design-ok: the one place text may be cut; the trip menu is headed with all of it */}
        <h1 data-trip-title="" title={name} className={`${subline ? 'truncate' : 'line-clamp-2 break-words'} ${stack.name} text-body font-semibold leading-5 text-[var(--text-primary)]`}>{name}</h1>
        {subline && <p className="text-pretty break-words text-meta text-[var(--text-muted)]"><MetaText text={subline} /></p>}
        {/* Tapping the name opens the menu, which shows all of it. Laid over the words, 8px in from the buttons on each side. */}
        <button
          type="button"
          aria-label={name}
          title={name}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={onMenu}
          className={`absolute left-2 right-2 top-1/2 h-11 -translate-y-1/2 ${stack.tap} rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]`}
        />
      </div>
      <div className={`flex shrink-0 items-center gap-2 ${stack.end}`}>
        {onAsk && (
          <Button variant="quiet" size="sm" className="min-w-11 !px-2" aria-label="Ask the assistant" onClick={onAsk}>
            Ask
          </Button>
        )}
        <IconButton icon="more" label={`Trip menu, ${name}`} aria-haspopup="dialog" aria-expanded={menuOpen} onClick={onMenu} />
      </div>
    </div>
  </header>
  )
})
TripHeader.displayName = 'TripHeader'
