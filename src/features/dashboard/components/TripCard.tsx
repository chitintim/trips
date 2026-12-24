import { Link } from 'react-router-dom'
import { Badge, Card, Icon } from '../../../components/ui'
import { confirmedCountLabel } from '../lib/confirmedLabel'
import { tripWhen } from '../lib/tripWhen'
import { formatDateRange, useTripToday } from '../../../lib/time'
import type { TripWithCount } from '../../../lib/queries/useTrip'
import { attentionLine } from '../lib/attention'
import { KeptOnPhone } from './KeptOnPhone'
import { TripMark } from './TripMark'
import { datesUndecided } from '../lib/datesUndecided'
import { DATES_UNDECIDED } from '../../../lib/tripDates'
import { MetaText } from '../../../components/ui/MetaText'

interface TripCardProps {
  trip: TripWithCount
}

/**
 * A current trip on "Your trips": date tile, name, place, dates, how long to go and who is going, and "Needs you" when
 * something on it waits for this person, with what that is when the database says. All of it comes with the trip list
 * (`my_dashboard`): the card loads nothing of its own, and the exact to-do list is worked out only when the trip is opened.
 * An expense still on this phone gets its own quiet line.
 */
export function TripCard({ trip }: TripCardProps) {
  const needsYou = (trip.attention_count ?? 0) > 0
  // "Today" is the trip's own calendar day (src/lib/time), so the countdown is the same for everyone.
  const today = useTripToday(trip)
  const undecided = datesUndecided(trip)
  const when = undecided ? '' : tripWhen(trip, today)
  const what = needsYou ? attentionLine(trip.attention_items) : ''
  const badge = needsYou ? (
    <Badge variant="warning" size="sm">
      Needs you
    </Badge>
  ) : null
  // "Needs you" is always the first thing on this line, on every card.
  const status = (
    <div className="flex flex-wrap items-center gap-2" data-testid="trip-status">
      {badge}
      <p className="min-w-0 text-body text-[var(--text-secondary)]">
        <MetaText parts={[when && <span className="font-semibold text-[var(--text-primary)]">{when}</span>, confirmedCountLabel(trip)]} />
      </p>
    </div>
  )
  return (
    <Card noPadding data-testid="trip-card">
      <Link to={`/${trip.id}`} className="block space-y-3 rounded-control p-4 hover:bg-[var(--surface-sunken)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--action)]">
        <div className="flex items-start gap-3">
          <TripMark trip={trip} />
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-heading text-[var(--text-primary)]">{trip.name}</h3>
            <p className="break-words text-meta text-[var(--text-muted)]">{trip.location}</p>
            <p className="text-meta text-[var(--text-muted)]">{undecided ? DATES_UNDECIDED : formatDateRange(trip.start_date, trip.end_date)}</p>
          </div>
          <Icon name="forward" size={20} className="self-center text-[var(--text-muted)]" />
        </div>
        <div className="space-y-1">
          {status}
          {what && (
            <p className="break-words text-body text-[var(--text-secondary)]">
              <MetaText text={what} />
            </p>
          )}
          <KeptOnPhone tripId={trip.id} />
        </div>
      </Link>
    </Card>
  )
}
