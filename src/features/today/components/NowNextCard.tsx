import { Card, Badge } from '../../../components/ui'
import { pickNowNext, usePlanItems } from '../../plan'
import type { PlanItem } from '../../plan'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { PlaceChip, googleMapsDirectionsUrl } from '../../places'
import { formatTime } from '../../timeline'
import { formatDay, tripWallClock, useNow } from '../../../lib/time'
import type { Trip } from '../../../types'

export interface NowNextCardProps {
  trip: Trip
}

/**
 * NOW/NEXT card (ongoing Today layout): the current plan item and the next
 * one coming up, each with its place chip and a Directions deep link. Which
 * item is which is `pickNowNext`, on the TRIP's wall clock (docs/TIME.md),
 * so it is right for a person viewing from another time zone and moves on by
 * itself.
 */
export function NowNextCard({ trip }: NowNextCardProps) {
  const { items } = usePlanItems(trip.id)
  const { data: places = [] } = usePlaces(trip.id)
  // database.types.ts does not carry trips.time_zone yet
  const clock = tripWallClock(trip as unknown as { time_zone?: string | null }, useNow())
  const { now, next } = pickNowNext(items, clock)

  if (!now && !next) return null

  const renderItem = (item: PlanItem, label: 'NOW' | 'NEXT') => {
    const place = item.placeId ? places.find((p) => p.id === item.placeId) : null
    return (
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Badge variant={label === 'NOW' ? 'success' : 'info'} size="sm">
            {label}
          </Badge>
          <span className="text-xs text-[var(--text-muted)]">
            {item.date === clock.date ? '' : `${formatDay(item.date)} `}
            {formatTime(item.startTime!)} local
          </span>
        </div>
        <p className="font-semibold text-[var(--text-primary)]">{item.title}</p>
        {place && (
          <div className="flex items-center gap-2 flex-wrap">
            <PlaceChip place={place} compact />
            <a
              href={googleMapsDirectionsUrl(place)}
              target="_blank"
              rel="noreferrer"
              className="text-sm text-[var(--text-accent)] hover:underline"
            >
              Directions →
            </a>
          </div>
        )}
      </div>
    )
  }

  return (
    <Card>
      <Card.Content className="space-y-4">
        {now && renderItem(now, 'NOW')}
        {next && renderItem(next, 'NEXT')}
      </Card.Content>
    </Card>
  )
}
