import { MetaText } from '../../../components/ui/MetaText'
import { useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { Button, Card, EmptyState, Icon, Modal, ProgressBar, Row, Skeleton, type IconName } from '../../../components/ui'
import { useTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useTimeline } from '../../../lib/queries/useTimeline'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { isConfirmationEnabled } from '../../../lib/tripStatus'
import { ParticipantList } from './ParticipantList'
import { DependencyGraph } from './DependencyGraph'
import { WaitlistPanel } from './WaitlistPanel'
import { StatusModal } from './StatusModal'
import { ManageParticipantSheet } from './ManageParticipantSheet'
import { ConfirmationSettingsSheet } from './ConfirmationSettingsSheet'
import { AddParticipantModal } from '../../../components/AddParticipantModal'
import { isOwnTravelRow } from '../lib/myTravel'
import { getMyTravelEvents, getMyExtraTravelLegs, travelEventFlightRef, travelEventAirportCode, travelLegSummary } from '../lib/travelDetails'
import { formatTime } from '../../timeline'
import { formatDay, tripToday } from '../../../lib/time'
import { RsvpStandingNotice } from './RsvpStandingNotice'
import { ReminderEmailsCard, type ReminderRow } from './ReminderEmailsCard'
import { useRsvpStandings } from '../lib/useRsvpStanding'
import { standingReplacesAnswerButton, stillInvitedCount } from '../lib/peopleSummary'
import { tripPlaces } from '../lib/rsvpStanding'
import { getWaitlistQueue, type QueueParticipant } from '../lib/waitlist'
import { RSVP_BUTTON_LABELS, RSVP_PROMPT, rsvpChipFor, type RsvpChip } from '../lib/rsvpLabels'
import { invitedLine, offerEndsSoon, offerEndsWords, placesLine, replyByLine } from '../lib/peopleWords'
import type { RsvpAnswer } from '../lib/rsvpAnswers'
import { rsvpButtonLabel } from '../lib/rsvpButtonLabel'

interface PeopleTabProps {
  tripId: string
  /** Opens the one travel sheet that TripDetail renders (the same one the ?open=travel-details link uses). */
  onOpenTravel: () => void
}

/** The "your reply" row for someone who has answered. */
const MY_REPLY: Record<Exclude<RsvpChip, 'no-reply'>, { title: string; icon: IconName }> = {
  going: { title: "You're going", icon: 'check' },
  'not-sure': { title: "You're not sure yet", icon: 'question' },
  waitlist: { title: "You're on the waitlist", icon: 'clock' },
  'not-going': { title: "You're not going", icon: 'close' },
}

/**
 * The People tab: who's going, in one list, with your own reply and travel at the top. The waitlist is a group in that list; "Who's waiting on whom" (when
 * somebody is waiting) and "Reply tracking" (organisers; also in the trip menu) open in sheets.
 *
 * Everything about replies is gated on trip.confirmation_enabled (via isConfirmationEnabled): without it this is a plain list of people and your travel.
 */
// one-primary: the filled "Invite someone" shows only once you have replied; the "Are you coming?" card only before.
export function PeopleTab({ tripId, onOpenTravel }: PeopleTabProps) {
  const { user } = useAuth()
  const { data: trip, isLoading: tripLoading, isError: tripError, refetch: refetchTrip } = useTrip(tripId)
  const {
    data: participants,
    isLoading: participantsLoading,
    isError: participantsError,
    refetch: refetchParticipants,
  } = useParticipants(tripId)

  const { data: timelineEvents = [] } = useTimeline(tripId)

  const [statusModalParticipant, setStatusModalParticipant] = useState<ParticipantWithUser | null>(null)
  const [statusPreset, setStatusPreset] = useState<RsvpAnswer | undefined>(undefined)
  const [addParticipantOpen, setAddParticipantOpen] = useState(false)
  const [manageParticipant, setManageParticipant] = useState<ParticipantWithUser | null>(null)
  const [waitingOpen, setWaitingOpen] = useState(false)
  const [trackingOpen, setTrackingOpen] = useState(false)

  const myTravel = useMemo(() => getMyTravelEvents(timelineEvents, user?.id), [timelineEvents, user?.id])
  const myExtraCount = useMemo(() => {
    const extra = getMyExtraTravelLegs(timelineEvents, user?.id)
    return extra.before.length + extra.after.length
  }, [timelineEvents, user?.id])
  const sharedTravel = !!user?.id && [myTravel.arrival, myTravel.departure].some((e) => e && !isOwnTravelRow(e, user.id))
  const hasAnyTravel = !!(myTravel.arrival || myTravel.departure) || myExtraCount > 0

  const people = useMemo(() => (participants ?? []).filter((p) => p.active !== false), [participants])
  const me = useMemo(() => people.find((p) => p.user_id === user?.id) ?? null, [people, user?.id])
  // One rule for "can run this trip" (organiser / creator / site admin).
  const { canManageTrip: isOrganizer } = useTripPermissions(trip)
  const confirmationEnabled = isConfirmationEnabled(trip)
  const readOnly = !!tripWriteState(trip).readOnly
  const standings = useRsvpStandings(trip, participants)
  const myStanding = user?.id ? (standings.get(user.id) ?? null) : null
  const openStatus = (p: ParticipantWithUser, answer?: RsvpAnswer) => {
    setStatusPreset(answer)
    setStatusModalParticipant(p)
  }

  // A link about the waitlist lands here and scrolls to the group, once it is drawn.
  const { hash } = useLocation()
  const ready = !tripLoading && !participantsLoading && !!trip
  useEffect(() => {
    if (ready && hash === '#waitlist') document.getElementById('waitlist')?.scrollIntoView?.()
  }, [ready, hash])

  if (tripLoading || participantsLoading) {
    return (
      <div className="space-y-6">
        <Skeleton variant="text" lines={2} />
        <Card>
          <Skeleton variant="list" lines={2} />
        </Card>
        <Card>
          <Skeleton variant="list" lines={5} />
        </Card>
      </div>
    )
  }

  if (tripError || participantsError || !trip) {
    return (
      <div>
        <EmptyState
          title="Couldn't load this trip's people."
          action={
            <Button
              variant="secondary"
              onClick={() => {
                refetchTrip()
                refetchParticipants()
              }}
            >
              Try again
            </Button>
          }
        />
      </div>
    )
  }

  const places = tripPlaces(trip, people)
  const headline = confirmationEnabled ? `${places.going} going` : `${people.length} ${people.length === 1 ? 'person' : 'people'}`
  const summary = confirmationEnabled ? placesLine(places) : ''
  const limit = confirmationEnabled ? places.capacity : null
  const invited = confirmationEnabled && isOrganizer ? invitedLine(stillInvitedCount(people), places.capacity) : ''
  const replyBy = confirmationEnabled ? replyByLine(trip.confirmation_deadline, trip) : null
  const alone = people.length === 1 && people[0].user_id === user?.id

  const chip = me && confirmationEnabled ? rsvpChipFor(me.confirmation_status) : null
  const standingTakesOver = !!myStanding && standingReplacesAnswerButton(myStanding)
  const notReplied = !!me && chip === 'no-reply'
  const askNow = notReplied && !readOnly && !standingTakesOver
  const myOffer =
    chip === 'waitlist' ? getWaitlistQueue(people as QueueParticipant[]).find((e) => e.participant.user_id === me?.user_id && e.hasActiveOffer) : undefined
  const reply = chip && chip !== 'no-reply' && !standingTakesOver ? MY_REPLY[chip] : null

  const waitingCount = confirmationEnabled
    ? people.filter((p) => p.confirmation_status === 'conditional' && (p.conditional_type === 'users' || p.conditional_type === 'both')).length
    : 0
  const showWaiting = waitingCount > 0
  const showWaitlist = confirmationEnabled && (places.waitlisted > 0 || (isOrganizer && places.capacity !== null))
  const canInvite = isOrganizer && !readOnly
  // Alone on the trip, inviting is the thing to do: a filled button, unless the reply is still to be given (one filled button on a screen).
  const inviteButton = canInvite && alone && !notReplied
  const manage = isOrganizer && !readOnly ? (p: ParticipantWithUser) => setManageParticipant(p) : undefined

  const travelLine = (verb: 'Arrive' | 'Leave', e: NonNullable<typeof myTravel.arrival>) =>
    [
      `${verb} ${formatDay(e.event_date)}${e.start_time ? `, ${formatTime(e.start_time)} local` : ''}`,
      travelEventFlightRef(e),
      travelEventAirportCode(e),
      travelLegSummary(e),
    ]
      .filter(Boolean)
      .join(' · ')
  const travelMeta = hasAnyTravel ? (
    <>
      {myTravel.arrival && <span className="block"><MetaText text={travelLine('Arrive', myTravel.arrival)} /></span>}
      {myTravel.departure && <span className="block"><MetaText text={travelLine('Leave', myTravel.departure)} /></span>}
      {myExtraCount > 0 && (
        <span className="block">
          {myExtraCount} more {myExtraCount === 1 ? 'journey' : 'journeys'}
        </span>
      )}
      {sharedTravel && <span className="block">Added by an organiser for more than one person.</span>}
    </>
  ) : readOnly ? (
    'No travel was added.'
  ) : (
    'Add when you arrive and leave'
  )

  const canTrack = isOrganizer && !readOnly
  const hasRows = !!me || canInvite || showWaiting
  const offerExpires = myOffer?.participant.waitlist_offer_expires_at

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-title text-[var(--text-primary)]">{headline}</h2>
        {/* The line under it says the same in words, so the bar is for the eye. */}
        {limit !== null && (
          <div className="py-1" data-testid="places-bar" aria-hidden="true">
            <ProgressBar size="sm" value={places.going} max={limit} />
          </div>
        )}
        {(summary || invited || replyBy || alone) && (
          <p className="text-meta text-[var(--text-secondary)]">
            {summary && <span className="block">{summary}</span>}
            {invited && <span className="block">{invited}</span>}
            {replyBy && <span className={`block ${replyBy.tone === 'warn' ? 'text-[var(--text-warn)]' : ''}`}>{replyBy.text}</span>}
            {alone && <span className="block">Nobody else is on this trip yet.{inviteButton ? ' You send a link; they join the trip and say if they’re coming.' : ''}</span>}
          </p>
        )}
        {inviteButton && (
          <div className="pt-2">
            <Button fullWidth onClick={() => setAddParticipantOpen(true)}>
              Invite someone
            </Button>
          </div>
        )}
      </div>

      {askNow && me && (
        <Card className="space-y-3" data-testid="people-reply">
          <h3 className="text-heading text-[var(--text-primary)]">{RSVP_PROMPT}</h3>
          <div className="space-y-2">
            <Button fullWidth onClick={() => openStatus(me, 'in')}>
              {RSVP_BUTTON_LABELS.in}
            </Button>
            <Button fullWidth variant="secondary" onClick={() => openStatus(me, 'cant-say-yet')}>
              {RSVP_BUTTON_LABELS['cant-say-yet']}
            </Button>
            <Button fullWidth variant="secondary" onClick={() => openStatus(me, 'out')}>
              {RSVP_BUTTON_LABELS.out}
            </Button>
          </div>
        </Card>
      )}

      {!readOnly && confirmationEnabled && me && myStanding && (
        <RsvpStandingNotice standing={myStanding} tripName={trip.name} onAnswer={(a) => openStatus(me, a)} primary={notReplied} />
      )}

      {hasRows && (
        <Card noPadding>
          {me && reply && (
            <Row
              leading={<Icon name={myOffer ? 'ticket' : reply.icon} />}
              // What the tap does, with your answer beneath. On an archived trip there is nothing to tap, so the answer is the title.
              title={myOffer ? 'A place is offered to you' : readOnly ? reply.title : rsvpButtonLabel(me.confirmation_status)}
              meta={readOnly ? undefined : offerExpires ? `Answer now: ${offerEndsWords(offerExpires)}` : reply.title}
              metaTone={!readOnly && offerExpires && offerEndsSoon(offerExpires) ? 'warn' : undefined}
              onClick={readOnly ? undefined : () => openStatus(me)}
            />
          )}
          {me && <Row leading={<Icon name="plane" />} title="Your travel" meta={travelMeta} onClick={readOnly ? undefined : onOpenTravel} />}
          {me && !readOnly && <ReminderEmailsCard tripId={tripId} me={me as unknown as ReminderRow} />}
          {canInvite && !inviteButton && (
            <Row leading={<Icon name="person-add" />} title="Invite someone" meta="Send them a link to this trip" onClick={() => setAddParticipantOpen(true)} />
          )}
          {canTrack && (
            <Row
              leading={<Icon name="settings" />}
              title="Reply tracking"
              meta="Who is asked, places and the reply-by date"
              onClick={() => setTrackingOpen(true)}
              aria-haspopup="dialog"
            />
          )}
          {showWaiting && (
            <Row
              leading={<Icon name="people" />}
              title="Who's waiting on whom"
              meta={waitingCount === 1 ? '1 person is waiting' : `${waitingCount} people are waiting`}
              onClick={() => setWaitingOpen(true)}
              aria-haspopup="dialog"
            />
          )}
        </Card>
      )}

      <ParticipantList
        // With reply tracking on, the waitlist is its own group below, so those people are left out here: everybody appears once.
        participants={showWaitlist ? people.filter((p) => p.confirmation_status !== 'waitlist') : people}
        currentUserId={user?.id}
        standings={isOrganizer ? standings : undefined}
        groupByStatus={confirmationEnabled}
        today={tripToday(trip)}
        canManage={!!manage}
        onManage={manage}
        onSelect={readOnly || !confirmationEnabled ? undefined : (p) => openStatus(p)}
        waitlist={
          showWaitlist ? (
            <WaitlistPanel
              tripId={tripId}
              participants={people}
              isOrganizer={isOrganizer && !readOnly}
              capacityLimit={trip.capacity_limit}
              trackingOn={confirmationEnabled}
              currentUserId={user?.id}
              onManage={manage}
            />
          ) : undefined
        }
      />

      {confirmationEnabled && (
        <StatusModal
          isOpen={!!statusModalParticipant}
          onClose={() => setStatusModalParticipant(null)}
          tripId={tripId}
          participant={statusModalParticipant}
          participants={participants || []}
          capacityLimit={trip.capacity_limit}
          confirmedCount={places.going}
          initialAnswer={statusPreset}
        />
      )}

      <Modal isOpen={waitingOpen} onClose={() => setWaitingOpen(false)} title="Who's waiting on whom" size="md">
        <DependencyGraph participants={people} />
      </Modal>

      {isOrganizer && <ConfirmationSettingsSheet isOpen={trackingOpen} onClose={() => setTrackingOpen(false)} tripId={tripId} isOrganizer />}

      {isOrganizer && (
        <AddParticipantModal
          isOpen={addParticipantOpen}
          onClose={() => setAddParticipantOpen(false)}
          tripId={tripId}
          existingParticipantIds={(participants || []).map((p) => p.user_id)}
          onSuccess={() => {}}
        />
      )}

      {/* Conditionally mounted so the balance lookup inside only fires while an organiser actually has it open. */}
      {manageParticipant && (
        <ManageParticipantSheet
          tripId={tripId}
          participant={manageParticipant}
          onClose={() => setManageParticipant(null)}
          participants={participants || []}
          baseCurrency={trip.base_currency}
          frozen={trip.settlement_snapshot != null}
          confirmationEnabled={confirmationEnabled}
          currentUserId={user?.id}
        />
      )}
    </div>
  )
}
