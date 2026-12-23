import { useState } from 'react'
import { AddParticipantModal } from '../../../components/AddParticipantModal'
import { Button, Card, Icon, Row, Section, type IconName } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { ConfirmationSettingsSheet } from '../../people/components/ConfirmationSettingsSheet'
import { AddToPlanSheet } from '../../plan'
import { hideSetupList, useSetupList, type SetupKey } from '../lib/setupList'
import type { Trip } from '../../../types'

export interface SetupListProps {
  trip: Trip
  readOnly: boolean
}

const ICON: Record<SetupKey, IconName> = { ask: 'people', places: 'person', replyBy: 'clock', invite: 'person-add', question: 'question' }

/** "Set up the trip", for organisers of a new trip: replies, places, reply-by, people, first question. Each row opens its own sheet. */
export function SetupList({ trip, readOnly }: SetupListProps) {
  const { user } = useAuth()
  const rows = useSetupList(trip)
  const [open, setOpen] = useState<SetupKey | null>(null)
  const close = () => setOpen(null)

  if (readOnly) return null

  return (
    <>
      {rows && (
        <Section title="Set up the trip">
          <Card noPadding data-testid="setup-list">
            {rows.map((row) => (
              <Row
                key={row.key}
                leading={<Icon name={row.done ? 'done' : ICON[row.key]} />}
                title={row.title}
                meta={row.done ? ['Done', row.meta].filter(Boolean).join(' · ') : row.meta}
                aria-haspopup="dialog"
                onClick={() => setOpen(row.key)}
              />
            ))}
          </Card>
          {/* 8px under the card's last row. */}
          <div className="pt-2">
            <Button variant="quiet" size="sm" onClick={() => hideSetupList(user?.id ?? '', trip.id)}>
              Hide this
            </Button>
          </div>
        </Section>
      )}
      {/* The sheets stay open when the last row ticks and the list goes. */}
      {(open === 'ask' || open === 'places' || open === 'replyBy') && <ConfirmationSettingsSheet isOpen onClose={close} tripId={trip.id} isOrganizer />}
      {open === 'invite' && <AddParticipantModal isOpen onClose={close} tripId={trip.id} onSuccess={() => undefined} />}
      {open === 'question' && <AddToPlanSheet isOpen onClose={close} trip={trip} defaultIsVote />}
    </>
  )
}
