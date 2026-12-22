import { useNavigate } from 'react-router-dom'
import { Badge, Card, Deadline } from '../../../components/ui'
import { replyByEnd } from '../../people/lib/replyBy'
import { StageRail, getTripAccentStyle } from '../../../components/layout'
import { getTripStatusLabel } from '../../../lib/tripStatus'
import { confirmedCountLabel } from '../lib/confirmedLabel'
import { effectiveTripStage } from '../../../lib/tripStage'
import { diffDays, formatDateRange, useTripToday } from '../../../lib/time'
import { isArchived } from '../../trip-lifecycle/lib/lifecycle'
import type { TripWithCount } from '../../../lib/queries/useTrip'

interface TripCardProps {
  trip: TripWithCount
}

/**
 * Dashboard trip card: per-trip accent (via getTripAccentStyle, deterministic
 * from trip id until a real accent_hue column exists), compact stage rail,
 * countdown, and a "Needs you" badge when something on this trip waits for
 * the current user. The badge comes with the trip list (`my_dashboard`): the
 * card loads nothing of its own, and the exact to-do list is worked out only
 * when the trip is opened.
 */
export function TripCard({ trip }: TripCardProps) {
  const navigate = useNavigate()
  const needsYou = (trip.attention_count ?? 0) > 0

  // "Today" is the trip's own calendar day (src/lib/time), so the countdown is the same for everyone.
  const today = useTripToday(trip)

  // Stage-driven UI runs on the EFFECTIVE stage (date-upgraded, never
  // downgraded) — a trip whose dates have started reads as ongoing even if
  // the organizer hasn't bumped the stored status yet.
  const stage = effectiveTripStage(trip, today)
  const isUpcoming = trip.start_date > today
  const isOngoing = stage === 'trip_ongoing'

  // Countdown chip (UX_REDESIGN.md Part 3 "Countdown: ... dashboard
  // TripCard chip"): days-to-go for upcoming trips, computed off local
  // midnight so it doesn't flicker between values within the same day.
  const daysToGo = isUpcoming ? diffDays(today, trip.start_date) : null

  return (
    <div data-trip-accent style={getTripAccentStyle(trip.id)}>
      <Card hoverable clickable onClick={() => navigate(`/${trip.id}`)} className="overflow-hidden">
        <div className="h-2 -mx-6 -mt-6 mb-4 bg-accent-500" />
        <Card.Content className="space-y-3 pt-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-semibold text-[var(--text-primary)] truncate">{trip.name}</h3>
              <p className="text-sm text-[var(--text-secondary)] truncate">{trip.location}</p>
            </div>
            {isArchived(trip) && (
              <Badge variant="neutral" size="sm">
                Archived
              </Badge>
            )}
            {needsYou && (
              <Badge variant="warning" size="sm" dot>
                Needs you
              </Badge>
            )}
          </div>

          <p className="text-sm text-[var(--text-secondary)]">{formatDateRange(trip.start_date, trip.end_date)}</p>

          <StageRail status={stage} compact />

          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="neutral" size="sm">
              {getTripStatusLabel(stage)}
            </Badge>
            {isOngoing && (
              <Badge variant="info" size="sm">
                Happening now
              </Badge>
            )}
            {daysToGo != null && (
              <Badge variant="neutral" size="sm">
                ⏳ {daysToGo === 0 ? 'Today' : `${daysToGo} day${daysToGo === 1 ? '' : 's'} to go`}
              </Badge>
            )}
            {isUpcoming && trip.confirmation_enabled === true && trip.confirmation_deadline && <Deadline date={replyByEnd(trip.confirmation_deadline, trip) ?? trip.confirmation_deadline} kind="deadline" size="sm" />}
            <span className="text-xs text-[var(--text-muted)]">{confirmedCountLabel(trip)}</span>
          </div>
        </Card.Content>
      </Card>
    </div>
  )
}
