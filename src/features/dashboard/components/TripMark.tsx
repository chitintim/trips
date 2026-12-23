import { DateTile, Icon } from '../../../components/ui'
import { datesUndecided } from '../lib/datesUndecided'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { tripHueStyle } from '../../../lib/tripColour'

/** The trip's tile: its first day, or, while there is none yet, the same tile with a calendar in it. */
export function TripMark({ trip }: { trip: TripWithCount }) {
  if (!datesUndecided(trip)) return <DateTile seed={trip.id} date={trip.start_date} />
  return (
    <span aria-hidden="true" data-trip-hue="" style={tripHueStyle(trip.id)} className="flex h-[52px] w-12 shrink-0 items-center justify-center rounded-control bg-[var(--trip)] text-[var(--on-trip)]">
      <Icon name="plan" />
    </span>
  )
}
