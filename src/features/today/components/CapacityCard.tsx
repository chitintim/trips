import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { Icon, Row } from '../../../components/ui'
import { rsvpButtonLabel } from '../../people/lib/rsvpButtonLabel'
import { useMyRsvpStanding } from '../../people/lib/useRsvpStanding'
import { standingReplacesAnswerButton, stillInvitedCount } from '../../people/lib/peopleSummary'
import { replyByLine } from '../../people/lib/peopleWords'
import { tripPlaces } from '../../people/lib/rsvpStanding'
import type { RsvpAnswer } from '../../people/lib/rsvpAnswers'
import { useNow } from '../../../lib/time'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { Trip } from '../../../types'

export interface CapacityCardProps {
  trip: Trip
  participants: ParticipantWithUser[]
  myParticipant: ParticipantWithUser | null
  confirmedCount: number
  /** Opens the RSVP sheet; the optional answer is preselected. */
  onOpenStatusModal: (answer?: RsvpAnswer) => void
}

/**
 * Rows for the "Who's coming" card: places, the reply-by date and, once you have replied, a way to change your answer. Answering for the first time is
 * the card at the top of Today. With reply tracking off the trip keeps its old capacity and reply-by date (so switching back on restores them); they are
 * not shown.
 */
export function CapacityCard({ trip, participants, myParticipant, confirmedCount, onOpenStatusModal }: CapacityCardProps) {
  const standing = useMyRsvpStanding(trip, participants, myParticipant?.user_id)
  const replied = !!myParticipant?.confirmation_status && myParticipant.confirmation_status !== 'pending'
  const now = useNow()
  if (trip.confirmation_enabled !== true) return null
  const replyBy = replyByLine(trip.confirmation_deadline, trip, now)
  const readOnly = !!tripWriteState(trip).readOnly
  const places = tripPlaces(trip, participants)
  const invited = stillInvitedCount(participants)

  let placesTitle: string | null = null
  if (places.capacity !== null) {
    const free = Math.max(0, places.free ?? 0)
    placesTitle = free === 0 ? `Full: ${confirmedCount} of ${places.capacity} places taken` : `${free} ${free === 1 ? 'place' : 'places'} left of ${places.capacity}`
  }
  const notes = [
    places.waitlisted > 0 ? `${places.waitlisted} on the waitlist` : null,
    places.capacity !== null && invited > places.capacity ? `${invited} invited for ${places.capacity} places` : null,
  ].filter(Boolean)

  return (
    <>
      {placesTitle && <Row title={placesTitle} meta={notes.length ? notes.join(' · ') : undefined} />}
      {replyBy && <Row title={<span className={replyBy.tone === 'warn' ? 'text-[var(--text-warn)]' : undefined}>{replyBy.text}</span>} />}
      {!readOnly && replied && !(standing && standingReplacesAnswerButton(standing)) && (
        <Row leading={<Icon name="edit" />} title={rsvpButtonLabel(myParticipant?.confirmation_status)} onClick={() => onOpenStatusModal()} />
      )}
    </>
  )
}
