import { DateTile, Icon } from '../../../components/ui'
import { parseDatesPending } from '../../today/lib/datePoll'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { tripHueStyle } from '../../../lib/tripColour'

/** True while the group is still choosing the dates: the trip's stored dates are a placeholder and are not shown. */
export function datesUndecided(trip: Pick<TripWithCount, 'chase_settings'>): boolean {
  return parseDatesPending(trip.chase_settings).pending
}

/** The trip's tile: its first day, or, while there is none yet, the same tile with a calendar in it. */
export function TripMark({ trip }: { trip: TripWithCount }) {
  if (!datesUndecided(trip)) return <DateTile seed={trip.id} date={trip.start_date} />
  return (
    <span aria-hidden="true" data-trip-hue="" style={tripHueStyle(trip.id)} className="flex h-[52px] w-12 shrink-0 items-center justify-center rounded-control bg-[var(--trip)] text-[var(--on-trip)]">
      <Icon name="plan" />
    </span>
  )
}
