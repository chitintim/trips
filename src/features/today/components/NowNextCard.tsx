import { MetaText } from '../../../components/ui/MetaText'
import { useNavigate } from 'react-router-dom'
import { Card, Icon, Row, Section } from '../../../components/ui'
import { pickNowNext, usePlanItems } from '../../plan'
import type { PlanItem } from '../../plan'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { googleMapsDirectionsUrl } from '../../places'
import { formatDay, formatPlanTime, tripWallClock, tripZone, useNow } from '../../../lib/time'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import type { Trip } from '../../../types'

export interface NowNextCardProps {
  trip: Trip
}

/**
 * "Now and next" (the on-trip Today): the current plan item and the next one, each with its place and a Directions link. Which item is which is
 * `pickNowNext`, on the TRIP's wall clock (docs/TIME.md), so it is right for a person viewing from another time zone and moves on by itself.
 */
export function NowNextCard({ trip }: NowNextCardProps) {
  const navigate = useNavigate()
  const { items } = usePlanItems(trip.id)
  const { data: places = [] } = usePlaces(trip.id)
  // database.types.ts does not carry trips.time_zone yet
  const zoned = trip as unknown as { time_zone?: string | null }
  const clock = tripWallClock(zoned, useNow())
  const { now, next } = pickNowNext(items, clock)

  if (!now && !next) return null

  const row = (item: PlanItem, label: 'Now' | 'Next') => {
    const place = item.placeId ? places.find((p) => p.id === item.placeId) : null
    // The destination's clock; its name is said only when the phone's differs (docs/TIME.md).
    const when = `${item.date === clock.date ? '' : `${formatDay(item.date)} `}${formatPlanTime(item.startTime!, item.date!, tripZone(zoned))}`
    const note = item.description?.split('\n').map((line) => line.trim()).find(Boolean)
    return (
      <Row
        key={label}
        leading={<Icon name={label === 'Now' ? 'clock' : 'forward'} />}
        title={item.title}
        meta={
          <>
            <MetaText parts={[<span className={label === 'Now' ? 'font-semibold text-[var(--text-success)]' : 'font-semibold'}>{label}</span>, <span>{when}</span>, place?.name]} />
            {note && <span className="block">{note}</span>}
          </>
        }
        onClick={() => navigate({ search: DEEP_LINKS.item(item.id) })}
        action={
          place ? (
            <a
              href={googleMapsDirectionsUrl(place)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Directions to ${place.name}`}
              className="inline-flex min-h-11 items-center rounded-control px-2 text-body font-semibold text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            >
              Directions
            </a>
          ) : undefined
        }
      />
    )
  }

  return (
    <Section title="Now and next">
      <Card noPadding>
        {now && row(now, 'Now')}
        {next && row(next, 'Next')}
      </Card>
    </Section>
  )
}
