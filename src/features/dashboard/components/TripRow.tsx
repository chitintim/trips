import type { ReactNode } from 'react'
import { Badge, Row } from '../../../components/ui'
import { formatDateRange } from '../../../lib/time'
import { confirmedCountLabel } from '../lib/confirmedLabel'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { KeptOnPhone } from './KeptOnPhone'
import { TripMark } from './TripMark'
import { datesUndecided } from '../lib/datesUndecided'
import { DATES_UNDECIDED } from '../../../lib/tripDates'

interface TripRowProps {
  trip: TripWithCount
  /** Left out where an action needs the width. */
  tile?: boolean
  /** Somebody else's public trip also says how many are going. */
  going?: boolean
  action?: ReactNode
}

/** A trip as a line in a list: past, archived, hidden and other people's public trips. */
export function TripRow({ trip, tile = true, going = false, action }: TripRowProps) {
  const needsYou = (trip.attention_count ?? 0) > 0
  return (
    <Row
      to={`/${trip.id}`}
      leading={tile ? <TripMark trip={trip} /> : undefined}
      title={
        <span role="heading" aria-level={3}>
          {trip.name}
        </span>
      }
      meta={
        <>
          <span className="block">{trip.location}</span>
          <span className="block">{datesUndecided(trip) ? DATES_UNDECIDED : formatDateRange(trip.start_date, trip.end_date)}</span>
          {(needsYou || going) && (
            <span className="flex flex-wrap items-center gap-x-2" data-testid="trip-status">
              {needsYou && (
                <Badge variant="warning" size="sm">
                  Needs you
                </Badge>
              )}
              {going && <span>{confirmedCountLabel(trip)}</span>}
            </span>
          )}
          <KeptOnPhone tripId={trip.id} />
        </>
      }
      action={action}
    />
  )
}
