import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { daysUntil } from '../../../lib/dates'
import { useTripToday } from '../../../lib/time'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { buildTravelCard } from '../lib/travelCardItems'
import { CalendarLinkSheet } from '../../calendar/CalendarLinkPanel'
import type { Trip, TripStatus } from '../../../types'

/**
 * The viewer's own travel around the trip, or (for someone who is coming and has
 * not added any) the way in to the travel sheet. Reads the already-mounted timeline query.
 */
export function YourTravelCard({
  trip,
  effectiveStage,
  isComing,
}: {
  trip: Trip
  effectiveStage: TripStatus
  isComing: boolean
}) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { data: events = [] } = useTimeline(trip.id)

  const today = useTripToday(trip)
  const [calendarOpen, setCalendarOpen] = useState(false)

  const model = useMemo(
    () =>
      buildTravelCard({
        events,
        userId: user?.id,
        tripStart: trip.start_date,
        tripEnd: trip.end_date,
        today,
        effectiveStage,
        isComing,
        daysToStart: daysUntil(trip.start_date, today),
      }),
    [events, user?.id, trip.start_date, trip.end_date, today, effectiveStage, isComing],
  )

  const readOnly = !!tripWriteState(trip).readOnly
  if (model.kind === 'none' || (readOnly && model.kind === 'empty')) return null
  const openTravel = () => navigate({ search: DEEP_LINKS.travelDetails() })

  if (model.kind === 'empty') {
    return (
      <Card>
        <Card.Content className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Your travel</h3>
            <p className="text-sm text-[var(--text-secondary)] mt-0.5">
              Add your travel so the group knows when you arrive and leave.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={openTravel} className="shrink-0">
            Add your travel
          </Button>
        </Card.Content>
      </Card>
    )
  }

  return (
    <Card>
      <Card.Content className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Your travel</h3>
          {!readOnly && (
            <Button size="sm" variant="secondary" onClick={openTravel}>
              Edit travel
            </Button>
          )}
        </div>
        <ul className="space-y-1">
          {model.rows.map((row) => (
            <li key={row.id} className="text-sm text-[var(--text-secondary)]">
              <span className="font-medium text-[var(--text-primary)]">{row.dateLabel}</span>
              {row.detail && <span> · {row.detail}</span>}
            </li>
          ))}
        </ul>
        <Button size="sm" variant="ghost" onClick={() => setCalendarOpen(true)}>
          Add to your calendar
        </Button>
        <CalendarLinkSheet readOnly={readOnly} tripId={trip.id} isOpen={calendarOpen} onClose={() => setCalendarOpen(false)} />
      </Card.Content>
    </Card>
  )
}
