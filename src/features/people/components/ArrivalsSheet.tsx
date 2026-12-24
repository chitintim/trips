import { useState } from 'react'
import { Button, Card, Modal, Row, Section } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { tripLink } from '../../../lib/share/tripLinks'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { formatDay, formatTime } from '../../../lib/time/format'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { noTravelLine, travelByDay, travelMessage, travelRowMeta } from '../lib/arrivals'
import { travelPeople } from '../lib/travelPeople'

interface ArrivalsSheetProps {
  onClose: () => void
  tripId: string
  tripName: string
  participants: ParticipantWithUser[]
  trackingOn: boolean
}

/** "Arrivals and departures": by day, who, when, which flight and airport; then who has not said. */
export function ArrivalsSheet({ onClose, tripId, tripName, participants, trackingOn }: ArrivalsSheetProps) {
  const { data: events = [] } = useTimeline(tripId)
  const [sharing, setSharing] = useState(false)
  const secrets = useTripSecrets(tripId)
  const list = travelByDay(events, travelPeople(participants, trackingOn))

  return (
    <Modal isOpen onClose={onClose} title="Arrivals and departures" size="md">
      <div className="space-y-4">
        {list.days.length === 0 && <p className="text-body text-[var(--text-secondary)]">Nobody has added their travel yet.</p>}
        {list.days.map((day) => (
          <Section key={day.date} title={formatDay(day.date)} level={3}>
            <Card noPadding className="-mx-[16px]">
              {day.rows.map((r) => (
                <Row
                  key={`${r.userId}-${r.direction}`}
                  leading={<span className="w-12 text-meta tabular-nums text-[var(--text-secondary)]">{r.time ? formatTime(r.time) : ''}</span>}
                  title={r.name}
                  meta={<MetaText text={travelRowMeta(r)} />}
                />
              ))}
            </Card>
          </Section>
        ))}
        {list.notSaid.length > 0 && <p className="text-body text-[var(--text-secondary)]">{noTravelLine(list.notSaid)}</p>}
        {list.days.length > 0 && (
          <Button fullWidth variant="secondary" onClick={() => setSharing(true)}>
            Share
          </Button>
        )}
      </div>
      {sharing && <ShareMessageSheet secrets={secrets} title="Share arrivals" message={travelMessage(tripName, list, tripLink(tripId))} onClose={() => setSharing(false)} />}
    </Modal>
  )
}
