import { Link, useNavigate } from 'react-router-dom'
import { Badge, Button, Card, DateTile, Icon } from '../../../components/ui'
import { confirmedCountLabel } from '../lib/confirmedLabel'
import { tripWhen } from '../lib/tripWhen'
import { formatDateRange, useTripToday } from '../../../lib/time'
import type { TripWithCount } from '../../../lib/queries/useTrip'

interface TripCardProps {
  trip: TripWithCount
  /** The next trip: the one card with the filled "Open trip" button. */
  featured?: boolean
}

/**
 * A current trip on "Your trips": date tile, name, place, dates, how long to go and who is going, and "Needs you" when
 * something on it waits for this person. The badge comes with the trip list (`my_dashboard`): the card loads nothing of
 * its own, and the exact to-do list is worked out only when the trip is opened.
 */
export function TripCard({ trip, featured = false }: TripCardProps) {
  const navigate = useNavigate()
  const needsYou = (trip.attention_count ?? 0) > 0
  // "Today" is the trip's own calendar day (src/lib/time), so the countdown is the same for everyone.
  const today = useTripToday(trip)
  const when = tripWhen(trip, today)
  const badge = needsYou ? (
    <Badge variant="warning" size="sm">
      Needs you
    </Badge>
  ) : null
  const count = (
    <p className="text-body text-[var(--text-secondary)]">
      {when && <span className="font-semibold text-[var(--text-primary)]">{when} · </span>}
      {confirmedCountLabel(trip)}
    </p>
  )
  const top = (
    <div className="flex items-start gap-3">
      <DateTile seed={trip.id} date={trip.start_date} />
      <div className="min-w-0 flex-1">
        <h3 className="break-words text-heading text-[var(--text-primary)]">{trip.name}</h3>
        <p className="break-words text-meta text-[var(--text-muted)]">{trip.location}</p>
        <p className="text-meta text-[var(--text-muted)]">{formatDateRange(trip.start_date, trip.end_date)}</p>
      </div>
      {!featured && <Icon name="forward" size={20} className="self-center text-[var(--text-muted)]" />}
    </div>
  )
  const linkClass = 'block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]'

  return (
    <Card noPadding data-testid="trip-card">
      {featured ? (
        <>
          <Link to={`/${trip.id}`} className={`${linkClass} rounded-card p-4`}>
            {top}
          </Link>
          <div className="space-y-3 px-4 pb-4">
            {count}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>{badge}</span>
              <Button onClick={() => navigate(`/${trip.id}`)}>Open trip</Button>
            </div>
          </div>
        </>
      ) : (
        <Link to={`/${trip.id}`} className={`${linkClass} space-y-3 p-4 hover:bg-[var(--surface-sunken)]`}>
          {top}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {count}
            {badge}
          </div>
        </Link>
      )}
    </Card>
  )
}
