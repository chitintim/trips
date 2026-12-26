import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { SETTLE_UP_LINK } from '../../expenses/money-space/moneyPositionView'
import { useSettleRows } from '../lib/useSettleRows'
import { Banner, ButtonStack, Modal, Button, Card, Row, Section, UserAvatar, useToast } from '../../../components/ui'
import { MetaText } from '../../../components/ui/MetaText'
import { NudgeDraftSheet } from '../../organizer/components/NudgeDraftSheet'
import { isOrganiserOwn, todoToBlocker } from '../../organizer/lib/blockers'
import { shownTitle } from '../../actions/lib/todoText'
import { useWaitingOn } from '../../../lib/queries/useTodos'
import { useSetReplyFor } from '../../../lib/queries/useSetReplyFor'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { formatDay, formatRelative } from '../../../lib/time/format'
import { getMyExtraTravelLegs, getMyTravelEvents } from '../lib/travelDetails'
import { travelLine } from '../lib/travelLine'
import { ReplyForSheet } from './ReplyForSheet'
import { SendTripLink } from './SendTripLink'
import { keepFocus, rememberFocus } from '../lib/keepFocus'
import { answeredThemselves, ONLY_THEY } from '../lib/ownAnswer'
import { useTrip } from '../../../lib/queries/useTrip'
import { tripToday } from '../../../lib/time'
import { useTripEmails, useUnplacedPeople } from '../../../lib/queries/useTripContacts'
import { useSubmitGuard } from '../../../lib/submitGuard'
import { notJoinedSentence } from '../lib/contacts'
import { useSetParticipantActive, useSetParticipantRole } from '../../../lib/queries/useConfirmations'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useCarriedBalances } from '../../../lib/queries/useCarriedBalances'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { evaluateRemovalGuard } from '../lib/removalGuard'
import { removalReason } from '../lib/removalReason'
import { firstNameOf, personName } from '../lib/personName'
import { rsvpStatusLabel } from '../lib/rsvpLabels'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface PersonSheetProps {
  tripId: string
  /** The person, newest copy. Rendered only while a name has been tapped (the organiser's lookups fire only then). */
  participant: ParticipantWithUser
  onClose: () => void
  /** Full active roster -- used for the "last organizer" guardrail and to seed the balance computation. */
  participants: ParticipantWithUser[]
  /** Trip's base currency, for formatting the outstanding-balance note. */
  baseCurrency: string
  /** The trip is frozen (settled): a few pence of old rounding is not a balance. */
  frozen?: boolean
  /** Whether this trip tracks RSVP confirmation status -- hides the reply when it carries no meaning. */
  confirmationEnabled: boolean
  currentUserId?: string
  /** Organiser or admin: their to-dos, and (unless the trip is read-only) a reminder, their reply, their role and removal. */
  isOrganizer: boolean
  readOnly: boolean
  /** When a reminder email last went to them (organisers). */
  reminded?: string | null
  /** Your own name: change your reply, or your travel. */
  onOpenReply?: () => void
  onOpenTravel?: () => void
}

/**
 * The person sheet, from tapping a name on People: their reply and note and their travel, for everybody; for organisers their open to-dos, a
 * reminder, a reply written down for them, and at the foot "Make organiser" and "Remove from trip" (behind an inline confirm step). `active` is
 * the soft-delete flag.
 */
export function PersonSheet(props: PersonSheetProps) {
  const { tripId, participant, onClose, confirmationEnabled, currentUserId, isOrganizer, readOnly, reminded, onOpenReply, onOpenTravel } = props
  const canManage = isOrganizer && !readOnly
  const isSelf = participant.user_id === currentUserId
  const { data: events = [] } = useTimeline(tripId)
  const mine = getMyTravelEvents(events, participant.user_id)
  const extra = getMyExtraTravelLegs(events, participant.user_id)
  const extraCount = extra.before.length + extra.after.length
  const name = personName(participant.user, { fallback: 'This person' })
  const chip = confirmationEnabled ? rsvpStatusLabel(participant.confirmation_status) : null
  const note = confirmationEnabled ? participant.confirmation_note?.trim() : null
  const waitingDate = participant.confirmation_status === 'conditional' ? participant.conditional_date : null
  const lines = [mine.arrival && travelLine('Arrive', mine.arrival), mine.departure && travelLine('Leave', mine.departure)].filter(Boolean)
  // Asked only for organisers: a member never requests an address.
  const emails = useTripEmails(isOrganizer ? tripId : undefined)
  const unjoined = isOrganizer && emails.available && !emails.hasJoined(participant.user_id)
  const address = isOrganizer && emails.available ? emails.emailOf(participant.user_id) : null
  const first = firstNameOf(participant.user) || name

  return (
    <Modal isOpen onClose={onClose} size="md" title={isSelf ? `${name} (you)` : name}>
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <UserAvatar avatarData={participant.user} size="md" alt="" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-body font-semibold text-[var(--text-primary)]">
              {participant.role === 'organizer' || chip ? <MetaText parts={[participant.role === 'organizer' && 'Organiser', chip]} /> : 'On the trip'}
            </p>
            {address && <p className="break-all text-meta text-[var(--text-secondary)]">{address}</p>}
            {waitingDate && <p className="text-meta text-[var(--text-secondary)]">Will know by {formatDay(waitingDate)}</p>}
            {canManage && !unjoined && reminded && participant.confirmation_status === 'pending' && (
              <p className="text-meta text-[var(--text-secondary)]">Reminded {formatRelative(reminded).toLowerCase()}</p>
            )}
            {note && <p className="break-words text-body text-[var(--text-primary)]">“{note}”</p>}
          </div>
        </div>

        {unjoined && (
          <div className="space-y-3">
            <p className="text-body text-[var(--text-primary)]">{notJoinedSentence(first)}</p>
            {!readOnly && <SendTripLink tripId={tripId} name={first} variant="primary" />}
          </div>
        )}

        {isOrganizer && <Place tripId={tripId} userId={participant.user_id} name={first} readOnly={readOnly} primary={!unjoined} />}

        {isSelf && !readOnly && confirmationEnabled && onOpenReply && (
          <Button variant="secondary" fullWidth onClick={onOpenReply}>
            Change my reply
          </Button>
        )}

        <Section title="Travel" level={3}>
          {lines.length === 0 && extraCount === 0 ? (
            <p className="text-body text-[var(--text-secondary)]">Nothing added yet.</p>
          ) : (
            <div className="space-y-1 text-body text-[var(--text-primary)]">
              {lines.map((l) => (
                <p key={l as string} className="break-words">
                  <MetaText text={l as string} />
                </p>
              ))}
              {extraCount > 0 && (
                <p>
                  {extraCount} more {extraCount === 1 ? 'journey' : 'journeys'}
                </p>
              )}
            </div>
          )}
          {isSelf && !readOnly && onOpenTravel && (
            <Button variant="quiet" onClick={onOpenTravel}>
              Your travel
            </Button>
          )}
        </Section>

        {isOrganizer && <PersonTodos {...props} unjoined={unjoined} />}
        {canManage && !isSelf && confirmationEnabled && <ReplyFor tripId={tripId} participant={participant} notJoined={unjoined} />}
        {canManage && <PersonActions {...props} />}
      </div>
    </Modal>
  )
}

/** Their open to-dos, and one reminder about all of them. */
function PersonTodos({ tripId, participant, currentUserId, readOnly, unjoined }: PersonSheetProps & { unjoined: boolean }) {
  const { waitingOn } = useWaitingOn(tripId)
  const [reminding, setReminding] = useState(false)
  // Somebody waiting for a place has "Give them a place" as the sheet's one filled button: the reminder is then the outlined one.
  const places = useUnplacedPeople(tripId)
  const placeFirst = places.available && places.ids.includes(participant.user_id) && !readOnly
  const todos = waitingOn?.byPerson.find((p) => p.userId === participant.user_id)?.todos ?? []
  if (!waitingOn || todos.length === 0) return null
  // An organiser's own jobs (decide, book, set up) are never reminded about, and nobody reminds themselves.
  // Somebody who has not joined gets the trip link first: it takes the place of the reminder.
  const nudge = unjoined || readOnly || participant.user_id === currentUserId ? [] : todos.filter((t) => !isOrganiserOwn(t))
  const blockers = nudge.map(todoToBlocker)
  return (
    <Section title="To-dos" count={todos.length} level={3}>
      <Card noPadding className="-mx-[16px]">
        {todos.map((t) => (
          <Row key={t.id} title={shownTitle(t.title)} meta={t.subtitle || undefined} />
        ))}
      </Card>
      {blockers.length > 0 && (
        <div className="pt-2">
          <Button fullWidth variant={placeFirst ? 'secondary' : 'primary'} onClick={() => setReminding(true)}>
            Send a reminder
          </Button>
        </div>
      )}
      {reminding && blockers[0] && (
        <NudgeDraftSheet
          isOpen
          onClose={() => setReminding(false)}
          tripId={tripId}
          targetUserId={participant.user_id}
          targetName={personName(participant.user)}
          blocker={blockers[0]}
          blockers={blockers}
          total={todos.length}
        />
      )}
    </Section>
  )
}

/**
 * Somebody who said yes after replies closed is going but has no place until an organiser gives it. Opening the sheet gives nothing: the button does.
 */
function Place({ tripId, userId, name, readOnly, primary }: { tripId: string; userId: string; name: string; readOnly: boolean; primary: boolean }) {
  const { available, ids, give } = useUnplacedPeople(tripId)
  const { showToast } = useToast()
  const guard = useSubmitGuard()
  const [giving, setGiving] = useState(false)
  const waiting = available && ids.includes(userId)
  // Given while the sheet was open (here or by another organiser): say so rather than have the lines just vanish.
  const [waited, setWaited] = useState(false)
  if (waiting && !waited) setWaited(true)
  // Said once: by focus moving to the sentence when it was given from here, by the status region when somebody else gave it.
  const [givenHere, setGivenHere] = useState(false)
  const done = useRef<HTMLParagraphElement>(null)
  const given = waited && !waiting
  useEffect(() => {
    if (given && givenHere) done.current?.focus()
  }, [given, givenHere])

  const run = async () => {
    const back = rememberFocus()
    setGiving(true)
    setGivenHere(true)
    try {
      await give(userId)
    } catch (err) {
      setGivenHere(false)
      back()
      showToast({ type: 'error', message: "Couldn't give them their place", description: friendlyMessage(err) })
    } finally {
      setGiving(false)
    }
  }

  const sentence = `${name} has their place.`
  if (!waiting && !waited) return null
  if (!waiting)
    return (
      <>
        <p role="status" className="text-body text-[var(--text-primary)] empty:hidden">{givenHere ? '' : sentence}</p>
        {givenHere && (
          <p ref={done} tabIndex={-1} className="text-body text-[var(--text-primary)]">
            {sentence}
          </p>
        )}
      </>
    )
  return (
    <div className="space-y-3">
      <p className="text-body text-[var(--text-primary)]">No door codes, tickets or payment details until you give them their place.</p>
      {!readOnly && (
        <Button write fullWidth variant={primary ? 'primary' : 'secondary'} isLoading={giving} onClick={() => guard.run(run)}>
          Give them a place
        </Button>
      )}
    </div>
  )
}

/** Only where the database can take it (useSetReplyFor). */
function ReplyFor({ tripId, participant, notJoined }: { tripId: string; participant: ParticipantWithUser; notJoined: boolean }) {
  const { available, setReply } = useSetReplyFor(tripId)
  const { data: trip } = useTrip(tripId)
  const [open, setOpen] = useState(false)
  if (!available) return null
  // The database takes no reply for somebody else once the trip is over (set_reply_for), so none is offered.
  if (trip && (trip.status === 'trip_completed' || trip.end_date < tripToday(trip))) {
    return <p className="text-body text-[var(--text-secondary)]">This trip is over, so a reply can’t be written down for anybody now.</p>
  }
  // A sheet already open stays, and says so itself.
  if (!open && answeredThemselves(participant)) {
    return (
      <p className="text-body text-[var(--text-secondary)]">
        {firstNameOf(participant.user) || personName(participant.user)} has answered for themselves, {ONLY_THEY}
      </p>
    )
  }
  return (
    <>
      <Button variant="secondary" fullWidth onClick={() => setOpen(true)}>
        Write down their reply
      </Button>
      {open && <ReplyForSheet tripId={tripId} person={participant} notJoined={notJoined} setReply={setReply} onClose={() => setOpen(false)} />}
    </>
  )
}

function PersonActions({
  tripId,
  participant,
  onClose,
  participants,
  baseCurrency,
  frozen = false,
  currentUserId,
}: PersonSheetProps) {
  const { showToast } = useToast()
  const setActive = useSetParticipantActive(tripId)
  const setRole = useSetParticipantRole(tripId)
  // Balance data is only needed to populate the inline heads-up note, so it's
  // fetched lazily here rather than in PeopleTab -- this sheet only mounts
  // while an organizer/admin has actually opened it (see PeopleTab.tsx).
  const { data: expensesData } = useExpenses(tripId)
  // Folded cross-trip carryovers count toward the outstanding-balance note
  // below -- same balance math (and same inputs) as every Money surface.
  const carried = useCarriedBalances(tripId)
  const { carryovers } = carried
  const rows = useSettleRows(tripId)
  const navigate = useNavigate()

  const [confirming, setConfirming] = useState(false)
  // The step's buttons replace one another: focus goes to the safe one, and back to "Remove from trip" after "Keep them".
  const keep = useRef<HTMLButtonElement>(null)
  const remove = useRef<HTMLButtonElement>(null)
  const role = useRef<HTMLButtonElement>(null)
  const step = (next: boolean) => {
    setConfirming(next)
    keepFocus(() => (next ? keep : remove).current)
  }

  // Fresh-state guarantee: reset the confirm step whenever a different
  // participant is opened, so a stale "confirming" state can never leak
  // from a previous person onto this one.
  useEffect(() => {
    setConfirming(false)
  }, [participant.user_id])

  const name = personName(participant.user, { fallback: 'This person' })
  const isSelf = participant.user_id === currentUserId

  const organizerCount = participants.filter((p) => p.role === 'organizer').length
  const isSoleOrganizer = participant.role === 'organizer' && organizerCount <= 1

  // Same rules as the server trigger guard_participant_removal (see
  // removalGuard.ts). While the expense data is still loading the guard
  // reports `loading` and removal stays blocked -- a missing balance must
  // never read as "no balance".
  const guard = evaluateRemovalGuard({
    userId: participant.user_id,
    // without the carried balances it reads as "still checking", never as "no balance"
    expenses: carried.known ? expensesData?.expenses : undefined,
    settlements: expensesData?.settlements,
    carryovers,
    activeUserIds: participants.map((p) => p.user_id),
    baseCurrency,
    frozen,
  })
  const blockRemoval = guard.blocked
  // Everything this person still pays or is still due, as Settle up lists it.
  const theirs = (rows ?? []).flatMap((r) => (r.from === participant.user_id ? [{ name: r.toName, minor: r.minor }] : r.to === participant.user_id && !r.held ? [{ name: r.fromName, minor: r.minor }] : []))
  const whyNot = removalReason({
    isSoleOrganizer,
    guard: rows === null && guard.hasBalance ? { ...guard, loading: true } : guard,
    firstName: isSelf ? '' : firstNameOf(participant.user) || 'this person',
    currency: baseCurrency,
    rows: theirs,
    onHold: (rows ?? []).find((r) => r.from === participant.user_id && r.onHold)?.onHold?.(currentUserId) ?? null,
  })
  const money = !isSoleOrganizer && !guard.loading && (guard.hasBalance || (!guard.hasUnconvertedExpenses && guard.hasOpenSettlement))
  const settleUp = money
    ? {
        label: 'Open Settle up',
        onClick: () => {
          onClose()
          navigate(`/${tripId}${SETTLE_UP_LINK}`)
        },
      }
    : undefined

  const handleRole = async (next: 'organizer' | 'participant') => {
    rememberFocus()
    try {
      await setRole.mutateAsync({ userId: participant.user_id, role: next })
      keepFocus(() => role.current)
      showToast({ type: 'success', message: next === 'organizer' ? `${name} is now an organiser` : `${name} is no longer an organiser` })
    } catch (err) {
      keepFocus(() => role.current)
      showToast({ type: 'error', message: "Couldn't change their role", description: friendlyMessage(err) })
    }
  }

  const handleRemove = async () => {
    if (blockRemoval) {
      showToast({
        type: 'error',
        message: guard.loading ? 'Still checking balances' : `${name} can't be removed yet`,
        description: guard.loading
          ? 'Try again in a moment.'
          : 'Settle up (and let any payment in progress finish) before removing them.',
      })
      return
    }
    const back = rememberFocus()
    try {
      await setActive.mutateAsync({ userId: participant.user_id, active: false })
      showToast({ type: 'success', message: `${name} removed from the trip`, description: 'Their past expenses stay in the ledger. If you add them back they start again with no reply.' })
      onClose()
    } catch (err) {
      back()
      showToast({ type: 'error', message: "Couldn't remove this person", description: friendlyMessage(err) })
    }
  }

  return (
    <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
      {!guard.hasBalance && guard.hasUnconvertedExpenses && (
        <Banner tone="warn">
          {name} paid or shares expenses that have no exchange rate yet, so their balance can&apos;t be worked out. Add the rate to those expenses before
          removing them.
        </Banner>
      )}
      {!confirming ? (
        <>
          {isSoleOrganizer && !isSelf && (
            <Banner tone="warn">
              {name} is the only organiser on this trip. Make someone else an organiser before removing them or stepping them down, or the trip will have
              nobody able to manage it.
            </Banner>
          )}
          <div className="space-y-3">
            <p className="text-body text-[var(--text-secondary)]">
              {participant.role === 'organizer' ? 'Organisers can manage the trip, invite people and answer for the group.' : 'Make them an organiser so they can help run the trip.'}
            </p>
            {participant.role === 'organizer' ? (
              <Button
                write
                ref={role}
                variant="secondary"
                fullWidth
                onClick={() => handleRole('participant')}
                isLoading={setRole.isPending}
                blocked={isSoleOrganizer ? { text: 'Make someone else an organiser first.' } : null}
              >
                Step down as organiser
              </Button>
            ) : (
              <Button write ref={role} variant="secondary" fullWidth onClick={() => handleRole('organizer')} isLoading={setRole.isPending}>
                Make organiser
              </Button>
            )}
            <Button write ref={remove} variant="danger-quiet" fullWidth onClick={() => step(true)} blocked={whyNot ? { text: whyNot, action: settleUp } : null}>
              Remove from trip
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <Banner tone="danger">
            Removes {name} from the trip. They can no longer see it, and any place or spot on the waitlist they had is freed. Their past expenses stay in the
            ledger. If you add them back later they start again with no reply.
          </Banner>
          <ButtonStack>
            <Button variant="danger" fullWidth onClick={handleRemove} isLoading={setActive.isPending}>
              Yes, remove {name}
            </Button>
            <Button ref={keep} variant="secondary" fullWidth onClick={() => step(false)} disabled={setActive.isPending}>
              Keep them
            </Button>
          </ButtonStack>
        </div>
      )}
    </div>
  )
}
