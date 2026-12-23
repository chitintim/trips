/** After an organiser moves or removes something others are on: "Saved", with "Tell the group" and a message ready to send. */
import { useState } from 'react'
import { useToast } from '../../../components/ui'
import { ShareMessageSheet } from '../../../components/ui/ShareMessageSheet'
import { useAuth } from '../../../hooks/useAuth'
import { useBookings } from '../../../lib/queries/useBookings'
import { useEssentials } from '../../../lib/queries/useEssentials'
import { useGroupUpdate } from '../../../lib/queries/useGroupUpdate'
import { useParticipants } from '../../../lib/queries/useTrip'
import { tripLink } from '../../../lib/share/tripLinks'
import { changeMessage, isMoved, type PlanMoment } from '../lib/planShare'
import type { Trip } from '../../../types'

export interface PlanChange {
  eventId: string
  title: string
  /** Who it is for; null is everyone. */
  participantIds: string[] | null
  before: PlanMoment
  /** Null = removed. */
  after: PlanMoment | null
}

/** True when it was said here, so the caller shows no message of its own. */
export type AnnounceChange = (change: PlanChange) => boolean

export function useTellGroup(trip: Trip) {
  const { showToast } = useToast()
  const { user } = useAuth()
  const { data: people = [] } = useParticipants(trip.id)
  const { data: bookings = [] } = useBookings(trip.id)
  const essentials = useEssentials(trip.id)
  const { emailGroup } = useGroupUpdate(trip.id, 'plan')
  const [message, setMessage] = useState<{ key: number; text: string } | null>(null)

  const announce: AnnounceChange = (change) => {
    const others = (change.participantIds ?? people.map((p) => p.user_id)).some((id) => id !== user?.id)
    if (!others || (change.after && !isMoved(change.before, change.after))) return false
    const text = changeMessage({
      tripName: trip.name,
      title: change.title,
      before: change.before,
      after: change.after,
      link: change.after ? tripLink(trip.id, `item:${change.eventId}`) : `${tripLink(trip.id)}/plan`,
      secrets: [...bookings.map((b) => b.confirmation_ref), ...essentials.items.map((e) => e.value)],
    })
    showToast({ type: 'success', message: change.after ? 'Saved' : 'Deleted', action: { label: 'Tell the group', onClick: () => setMessage({ key: Date.now(), text }) } })
    return true
  }

  const sheet = message && <ShareMessageSheet key={message.key} title="Tell the group" message={message.text} emailGroup={emailGroup} onClose={() => setMessage(null)} />

  return { announce, sheet }
}
