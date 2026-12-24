import { MetaText } from '../../../components/ui/MetaText'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Badge, Card, Deadline, Icon, Row, Section } from '../../../components/ui'
import { useBookings } from '../../../lib/queries/useBookings'
import { DEEP_LINKS } from '../../../lib/todos/copy'
import { usePlaces } from '../../../lib/queries/usePlaces'
import { useSections } from '../../../lib/queries/usePlanning'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useAllParticipants } from '../../../lib/queries/useTrip'
import { ShowSheet } from '../../essentials/components/ShowSheet'
import { bookingViews } from '../../essentials/lib/essentialsModel'
import { showBooking, type ShowThing } from '../../essentials/lib/showThing'

const SHOWN = 5

const freeUntil = (b: { cancellation_deadline?: string | null }) => (b.cancellation_deadline && new Date(b.cancellation_deadline).getTime() > Date.now() ? b.cancellation_deadline : null)

/**
 * The trip's bookings, with a free-cancellation date still to come. A status key is never shown as it is stored. While "Good to have" lists the bookings
 * (`listedAbove`), only those that can still be cancelled for free stay here.
 */
export function KeyBookingsCard({ tripId, onCheckBringList, listedAbove = false }: { tripId: string; onCheckBringList?: () => void; listedAbove?: boolean }) {
  const navigate = useNavigate()
  const { data: bookings = [] } = useBookings(tripId)
  const { data: events = [] } = useTimeline(tripId)
  const { data: places = [] } = usePlaces(tripId)
  const { data: sections = [] } = useSections(tripId)
  const { data: people = [] } = useAllParticipants(tripId)
  const [showing, setShowing] = useState<ShowThing | null>(null)
  const active = bookings.filter((b) => b.status !== 'cancelled' && (!listedAbove || freeUntil(b)))
  if (active.length === 0 && !onCheckBringList) return null

  return (
    <Section title={active.length ? 'Bookings' : 'Before you go'}>
      <Card noPadding>
        {active.slice(0, SHOWN).map((b) => {
          const pending = b.status === 'pending'
          const free = freeUntil(b)
          return (
            <Row
              key={b.id}
              leading={<Icon name="ticket" />}
              title={b.title}
              meta={
                pending && free ? (
                  <MetaText
                    parts={[
                      'Not confirmed yet',
                      <>
                        Free cancellation: <Deadline date={free} kind="deadline" size="sm" />
                      </>,
                    ]}
                  />
                ) : free ? (
                  <span className="flex flex-wrap items-center gap-2">
                    Free cancellation <Deadline date={free} kind="deadline" size="sm" />
                  </span>
                ) : pending ? (
                  'Not confirmed yet'
                ) : undefined
              }
              trailing={pending ? undefined : <Badge variant="success">Booked</Badge>}
              // Its place on the plan, else the booking itself, large.
              onClick={
                b.option_id
                  ? () => navigate({ search: DEEP_LINKS.item(b.option_id as string) })
                  : () => {
                      const view = bookingViews({ bookings: [b], events, places, sections })[0]
                      setShowing(showBooking(view, (id) => people.find((p) => p.user_id === id)?.user?.full_name || 'Someone'))
                    }
              }
            />
          )
        })}
        {onCheckBringList && <Row leading={<Icon name="bring" />} title="Check the bring list" onClick={onCheckBringList} />}
      </Card>
      {showing && <ShowSheet tripId={tripId} thing={showing} onClose={() => setShowing(null)} />}
    </Section>
  )
}
