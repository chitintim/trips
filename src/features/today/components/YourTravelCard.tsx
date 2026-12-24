import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Icon, Row, Section } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { daysUntil } from '../../../lib/dates'
import { useTripToday } from '../../../lib/time'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { buildTravelCard } from '../lib/travelCardItems'
import { CalendarLinkSheetLater } from '../../calendar/CalendarLinkLater'
import type { Trip, TripStatus } from '../../../types'

/**
 * The viewer's own travel around the trip, or (for someone who is coming and has
 * not added any) the way in to the travel sheet. Reads the already-mounted timeline query.
 */
export function YourTravelCard({ trip, effectiveStage, isComing }: { trip: Trip; effectiveStage: TripStatus; isComing: boolean }) {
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

  return (
    <Section
      title="Your travel"
      action={
        model.kind === 'items' && !readOnly ? (
          <Button size="sm" variant="quiet" onClick={openTravel}>
            Edit travel
          </Button>
        ) : undefined
      }
    >
      <Card noPadding>
        {model.kind === 'empty' ? (
          <Row leading={<Icon name="plane" />} title="Add your travel" meta="So the group knows when you arrive and leave" onClick={openTravel} />
        ) : (
          <>
            {model.rows.map((row) => (
              <Row key={row.id} leading={<Icon name="plane" />} title={row.dateLabel} meta={row.detail || undefined} />
            ))}
            <Row leading={<Icon name="plan" />} title="Add to your calendar" onClick={() => setCalendarOpen(true)} aria-haspopup="dialog" />
          </>
        )}
      </Card>
      {model.kind === 'items' && <CalendarLinkSheetLater readOnly={readOnly} tripId={trip.id} isOpen={calendarOpen} onClose={() => setCalendarOpen(false)} />}
    </Section>
  )
}
