import { useNavigate } from 'react-router-dom'
import { Badge, Card, Deadline, Icon, Row, Section } from '../../../components/ui'
import { useBookings } from '../../../lib/queries/useBookings'
import { DEEP_LINKS } from '../../../lib/todos/copy'

const SHOWN = 5

/** The trip's bookings, with a free-cancellation date still to come. A status key is never shown as it is stored. */
export function KeyBookingsCard({ tripId, onCheckBringList }: { tripId: string; onCheckBringList?: () => void }) {
  const navigate = useNavigate()
  const { data: bookings = [] } = useBookings(tripId)
  const active = bookings.filter((b) => b.status !== 'cancelled')
  if (active.length === 0 && !onCheckBringList) return null

  return (
    <Section title={active.length ? 'Bookings' : 'Before you go'}>
      <Card noPadding>
        {active.slice(0, SHOWN).map((b) => {
          const pending = b.status === 'pending'
          const free = b.cancellation_deadline && new Date(b.cancellation_deadline).getTime() > Date.now() ? b.cancellation_deadline : null
          return (
            <Row
              key={b.id}
              leading={<Icon name="ticket" />}
              title={b.title}
              meta={
                pending && free ? (
                  <span>
                    Not confirmed yet · Free cancellation: <Deadline date={free} kind="deadline" size="sm" />
                  </span>
                ) : free ? (
                  <span className="flex flex-wrap items-center gap-2">
                    Free cancellation <Deadline date={free} kind="deadline" size="sm" />
                  </span>
                ) : pending ? (
                  'Not confirmed yet'
                ) : undefined
              }
              trailing={pending ? undefined : <Badge variant="success">Booked</Badge>}
              onClick={b.option_id ? () => navigate({ search: DEEP_LINKS.item(b.option_id as string) }) : undefined}
            />
          )
        })}
        {onCheckBringList && <Row leading={<Icon name="bring" />} title="Check the bring list" onClick={onCheckBringList} />}
      </Card>
    </Section>
  )
}
