import { useUnplacedPeople } from '../../../lib/queries/useTripContacts'
import { useEffect, useRef, useState } from 'react'
import { offerable } from '../../../lib/deletedMember'
import {
  Modal,
  Banner,
  Button,
  Input,
  OptionCard,
  Chip,
  TextArea,
  CheckRow,
  Note,
  ConfirmationStatusBadge,
  useToast,
  ConfirmDiscardSheet,
} from '../../../components/ui'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import { useTrip } from '../../../lib/queries/useTrip'
import { useRoughConversion, useYourCostHeadline } from '../../../lib/queries/useYourCostModel'
import type { Trip } from '../../../types'
import { useUpdateConfirmationStatus, ConfirmationStatus, ConditionalType } from '../../../lib/queries/useConfirmations'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { useFormDraft } from '../../../lib/forms/useFormDraft'
import { deviceZone, formatDateRange, formatDeadline, formatInstantDay, todayLocal, tripToday, tripZone, useNow } from '../../../lib/time'
import { datesUndecided } from '../../../lib/tripDates'
import { useBookings } from '../../../lib/queries/useBookings'
import { BookedForYou } from './BookedForYou'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import {
  resolveImIn,
  resolveCantSayYet,
  resolveImOut,
  answerFromStatus,
  waitingOnFromStatus,
  type RsvpAnswer,
} from '../lib/rsvpAnswers'
import { buildRsvpCostLine } from '../lib/roughCost'
import { replyByWords } from '../lib/peopleWords'
import { personName } from '../lib/personName'
import { joinBlockedByWaitlist, PLACE_HELD_TEXT, tripPlaces } from '../lib/rsvpStanding'
import { statusAfterImIn, toRulePeople } from '../lib/capacityRule'
import { rsvpOutcomeToast } from '../lib/rsvpOutcome'
import { RSVP_PROMPT, RSVP_BUTTON_LABELS, rsvpStatusLabel } from '../lib/rsvpLabels'
import { BOOKED_COSTS_STAND, LATE_REPLY_NOTE, lateReplyNote, NOTE_IS_SHARED, SHARE_STANDS } from '../lib/rsvpTerms'
import { useStepFocus } from '../lib/keepFocus'
import { confirmationDeadlineDate } from '../lib/rsvpStanding'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

// ============================================================================
// CONFIG
// ============================================================================

/**
 * RSVP: three human answers over seven statuses (UX_REDESIGN.md Part 4).
 * The participant-facing choice is ALWAYS one of these three big answers —
 * waitlist/pending are system states and never appear as choices here (see
 * ../lib/rsvpAnswers.ts for the full status mapping + rationale). Organizer
 * views (ParticipantList/DependencyGraph/WaitlistPanel) keep full
 * 7-status fidelity — this is presentation-layer only, same
 * table, same enum.
 */
function rsvpAnswerOptions(hasCapacityLimit: boolean, inMeans: string): Array<{ value: RsvpAnswer; label: string; description: string }> {
  return [
    { value: 'in', label: RSVP_BUTTON_LABELS.in, description: inMeans },
    { value: 'cant-say-yet', label: RSVP_BUTTON_LABELS['cant-say-yet'], description: hasCapacityLimit ? "Your place isn't held." : 'Nothing is booked for you yet.' },
    { value: 'out', label: RSVP_BUTTON_LABELS.out, description: "The group won't count on you." },
  ]
}

/** The end of a live offer of a freed place, or null. */
function liveOfferOf(p: ParticipantWithUser | null | undefined, now: number): string | null {
  const ends = p?.confirmation_status === 'waitlist' ? p.waitlist_offer_expires_at : null
  return ends && new Date(ends).getTime() > now ? ends : null
}

/** What a reply amounts to, to tell whether somebody else changed it while the sheet was open. */
const replySignature = (p: ParticipantWithUser | null | undefined): string =>
  p ? JSON.stringify([p.confirmation_status ?? 'pending', p.confirmation_note ?? null, p.conditional_type ?? 'none', p.conditional_date ?? null, p.conditional_user_ids ?? null]) : ''

// ============================================================================
// COMPONENT
// ============================================================================

interface StatusModalProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  /** The current user's own participant row. */
  participant: ParticipantWithUser | null
  /** All participants, for the conditional-on-users picker + circular-dependency warning. */
  participants: ParticipantWithUser[]
  capacityLimit: number | null
  /** No longer used: the screen works the count out from `participants` with the shared rule. Kept so existing callers still compile. */
  confirmedCount?: number
  /** Preselects this answer when the modal opens (e.g. "I'd still like to come" -> 'in'). */
  initialAnswer?: RsvpAnswer
  /**
   * Optional. The pre-formatted "Your cost" headline (e.g. `yourCostHeadline(buildYourCost(...))`,
   * "≈£400 – £580") for this person. When given it is shown in the "What 'I'm in' means" step as an
   * estimate; when absent the organizer's rough figure (trips.estimated_accommodation_cost) is shown instead.
   */
  yourCostText?: string | null
  roughConversion?: { baseCurrency: string; convertedBase: number | null } | null
}

/**
 * RSVP status picker (UX_REDESIGN.md Part 4 "RSVP: three human answers over
 * seven statuses"): step 1 is three big human choices — "I'm in" / "Can't
 * say yet" / "I'm out" — rather than the raw 7-status list. "Can't say yet"
 * branches into a follow-up ("What are you waiting on?") that resolves to
 * the existing conditional/interested machinery; "I'm out" resolves to
 * declined (or a self-service cancellation, replacing the old
 * organizer-contact dead-end, when the participant was previously
 * confirmed — same warning copy as before). Same enum/table throughout —
 * presentation only. Keeps the Form & Flow Standard (draft handling here is
 * deliberately disabled, see below) and the note/review step.
 *
 * IMPORTANT server-authoritative behavior: a BEFORE UPDATE trigger
 * (enforce_capacity_limit) on trip_participants can silently rewrite a
 * requested 'confirmed' status to 'waitlist' (with an auto-note) if the
 * trip is at capacity, and sets/clears confirmed_at itself — the client
 * must never assume the requested status stuck. After the mutation
 * settles we always refetch (React Query invalidation already does this)
 * and compare the *server's* resulting status against what was requested,
 * surfacing a reconciliation message if they differ instead of just
 * closing on the optimistic value.
 */
interface StatusFormValues {
  /** The human answer. Null until the participant picks one (or one is inferred from an existing record on open). */
  answer: RsvpAnswer | null
  /** "Not sure yet": the two optional things somebody can be waiting on. */
  waitDate: boolean
  waitPeople: boolean
  conditionalDate: string
  conditionalUserIds: string[]
  note: string
  agreedToTerms: boolean
}

function seedFromParticipant(participant: ParticipantWithUser | null, initialAnswer?: RsvpAnswer): StatusFormValues {
  const status = (participant?.confirmation_status as ConfirmationStatus) || 'pending'
  const conditionalType = (participant?.conditional_type as ConditionalType) || 'none'
  const waitingOn = waitingOnFromStatus(status, conditionalType)
  return {
    answer: initialAnswer ?? answerFromStatus(status),
    waitDate: waitingOn === 'date' || waitingOn === 'both',
    waitPeople: waitingOn === 'someone' || waitingOn === 'both',
    conditionalDate: participant?.conditional_date || '',
    conditionalUserIds: participant?.conditional_user_ids || [],
    note: participant?.confirmation_note || '',
    agreedToTerms: false,
  }
}

/** Resolves the form into the status and conditionalType to write. A chip with nothing filled in under it counts as nothing. */
function resolveStatus(values: StatusFormValues, wasConfirmed: boolean): { status: ConfirmationStatus; conditionalType: ConditionalType } {
  if (values.answer === 'in') return resolveImIn()
  if (values.answer === 'out') return resolveImOut(wasConfirmed)
  if (values.answer !== 'cant-say-yet') return { status: 'pending', conditionalType: 'none' }
  const date = values.waitDate && !!values.conditionalDate
  const people = values.waitPeople && values.conditionalUserIds.length > 0
  return resolveCantSayYet(date && people ? 'both' : date ? 'date' : people ? 'someone' : 'just-thinking')
}

type Step = 'offer' | 'answer' | 'not-sure' | 'review'

/**
 * Opened with an answer already given (Today's "I'm in"), the sheet starts at the second step. A held place keeps "I'm in" on the first, which says
 * why. Somebody holding an offer starts on the offer itself.
 */
function firstStep(initialAnswer: RsvpAnswer | undefined, inBlocked: boolean, offered: boolean): Step {
  if (!initialAnswer) return offered ? 'offer' : 'answer'
  if (initialAnswer === 'in' && inBlocked) return 'answer'
  return initialAnswer === 'cant-say-yet' ? 'not-sure' : 'review'
}

/**
 * Host-facing modal. Looks up the trip and, once it is loaded, the same
 * "Your cost" model Today uses, so "What 'I'm in' means" quotes the real
 * figure whenever the plan has prices.
 */
export function StatusModal(props: Omit<StatusModalProps, 'yourCostText' | 'roughConversion'>) {
  const { data: trip } = useTrip(props.tripId)
  if (!trip) return <StatusModalBody {...props} />
  return <StatusModalWithCost {...props} trip={trip} />
}

function StatusModalWithCost({ trip, ...props }: Omit<StatusModalProps, 'yourCostText' | 'roughConversion'> & { trip: Trip }) {
  const yourCostText = useYourCostHeadline(trip)
  const roughConversion = useRoughConversion(trip)
  return <StatusModalBody {...props} yourCostText={yourCostText} roughConversion={roughConversion} />
}

// one-primary: the offer step has its own filled button and no footer; every other step has only the footer's.
function StatusModalBody({
  isOpen,
  onClose,
  tripId,
  participant,
  participants,
  capacityLimit,
  initialAnswer,
  yourCostText,
  roughConversion,
}: StatusModalProps) {
  const unplacedIds = useUnplacedPeople(tripId).ids
  const { data: trip } = useTrip(tripId)
  const costLine = buildRsvpCostLine(trip, yourCostText, roughConversion)
  // A freed place is being offered to the waitlist first: "I'm in" would jump the queue.
  // Applies to anyone who is not going and not already queued (undecided, declined or cancelled).
  const inBlocked = !!trip && trip.confirmation_enabled === true && joinBlockedByWaitlist(participant?.confirmation_status, tripPlaces(trip, participants))
  const inBlockedText = inBlocked ? PLACE_HELD_TEXT : null
  const updateStatus = useUpdateConfirmationStatus(tripId)
  const { showToast } = useToast()

  const now = useNow()
  // The newest copy of the person's own row: the one handed in may be the copy taken when the sheet was opened.
  const current = participants.find((p) => p.user_id === participant?.user_id) ?? participant
  // What the sheet was opened on, to say so when the offer ends or somebody else changes the reply meanwhile.
  const [opened, setOpened] = useState(() => ({ signature: replySignature(current), offer: liveOfferOf(current, Date.now()) }))
  const submitting = useRef(false)

  const [step, setStep] = useState<Step>(() => firstStep(initialAnswer, inBlocked, !!opened.offer))
  useStepFocus(isOpen ? step : null)

  // This modal always edits the current user's own participant record (no
  // create mode) -- draft persistence is disabled so a stale autosave from
  // an earlier abandoned edit (e.g. a different candidate status/note left
  // over from a prior open) can never leak in ahead of the live record
  // (Form & Flow Standard §5.2). Keyed per trip+user purely for clarity;
  // with persistence disabled the key is otherwise inert.
  const draftKey = participant ? `status-modal:${tripId}:${participant.user_id}` : 'status-modal:inactive'
  const { values, setValues, updateField, clearDraft } = useFormDraft<StatusFormValues>(
    draftKey,
    seedFromParticipant(participant, initialAnswer),
    { enabled: false }
  )
  const { answer, waitDate, waitPeople, conditionalDate, conditionalUserIds, note, agreedToTerms } = values

  const setAnswer = (v: RsvpAnswer) => updateField('answer', v)
  const setConditionalDate = (v: string) => updateField('conditionalDate', v)
  const setConditionalUserIds = (updater: (prev: string[]) => string[]) =>
    setValues((prev) => ({ ...prev, conditionalUserIds: updater(prev.conditionalUserIds) }))
  const setNote = (v: string) => updateField('note', v)
  const setAgreedToTerms = (v: boolean) => updateField('agreedToTerms', v)

  const wasConfirmed = participant?.confirmation_status === 'confirmed'
  const { status, conditionalType } = resolveStatus(values, wasConfirmed)

  // Fresh-state guarantee: every time the modal is (re)opened for a given
  // participant, re-seed from the current record — an edit-modal always
  // reflects the server's latest truth rather than a possibly-stale draft
  // from a much older session (useFormDraft's own 24h TTL is the second
  // line of defense for the "same session, app-switched" case).
  useEffect(() => {
    if (isOpen && participant) {
      const offer = liveOfferOf(current, Date.now())
      submitting.current = false
      setOpened({ signature: replySignature(current), offer })
      setStep(firstStep(initialAnswer, inBlocked, !!offer))
      setValues(seedFromParticipant(participant, initialAnswer))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, participant?.user_id, initialAnswer])

  const isDirty = participant
    ? JSON.stringify(values) !== JSON.stringify(seedFromParticipant(participant, initialAnswer))
    : false
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)

  const handleClose = () => confirmClose(onClose)

  // "Confirmed user chose to enter the cancellation flow from the read-only
  // recap" -- reset on every open/participant change so a stale flag from a
  // previous session can never skip the recap. Declared unconditionally
  // (before the `if (!participant) return null` below) per the rules of
  // hooks -- every hook in this component must run on every render.
  const [showCancelFlow, setShowCancelFlow] = useState(false)
  useEffect(() => {
    if (isOpen) setShowCancelFlow(false)
     
  }, [isOpen, participant?.user_id])

  const { data: bookings } = useBookings(isOpen ? tripId : undefined)

  if (!participant) return null

  const tracking = trip?.confirmation_enabled === true
  const zone = tripZone(trip)
  const liveOffer = liveOfferOf(current, now.getTime())
  // While saving, the reply on screen is already the new one: the offer is still the one being answered.
  const offer = updateStatus.isPending ? opened.offer : liveOffer
  const offerEnded = !!opened.offer && !offer && current?.confirmation_status === 'waitlist'
  const changedElsewhere = !submitting.current && !updateStatus.isPending && replySignature(current) !== opened.signature
  const shownStep: Step = step === 'offer' && !offer ? 'answer' : step

  // The terms say only what is true for this trip.
  const committed = !!bookings?.some((b) => (b.status as string) !== 'cancelled') || (tracking && !!trip?.confirmation_message?.trim())
  const deadline = tracking ? (trip?.confirmation_deadline ?? null) : null
  const replyByDay = trip && deadline ? confirmationDeadlineDate(deadline, zone) : null
  // somebody answering is told only while there is a place to hold, and never somebody who has one
  const lateNote =
    !!trip && !!replyByDay && replyByDay >= tripToday(trip, now) && !offer && !!lateReplyNote({ confirmed: participant?.confirmation_status === 'confirmed', organiser: false, free: tripPlaces({ ...trip, capacity_limit: trip.capacity_limit ?? capacityLimit }, participants).free })
  const replyByText = trip && deadline && !offer ? `${replyByWords(deadline, trip, now)}`.replace(/\.?$/, '.') : null

  const bookedForYou = (
    <BookedForYou
      tripId={tripId}
      userId={participant.user_id}
      activeUserIds={participants.filter((p) => p.active !== false).map((p) => p.user_id)}
      baseCurrency={trip?.base_currency ?? 'GBP'}
      frozen={trip?.settlement_snapshot != null}
    />
  )

  // The same rule the database applies (capacityRule.ts): would "I'm in" be turned into the waitlist?
  const capacityWillWaitlist =
    answer === 'in' &&
    !!trip &&
    statusAfterImIn({
      capacity: trip.capacity_limit ?? capacityLimit,
      trackingOn: trip.confirmation_enabled === true,
      people: toRulePeople(participants),
      actorId: participant.user_id,
      now: Date.now(),
    }) === 'waitlist'

  // Already-confirmed users get a read-only recap EXCEPT for the "I'm out"
  // path -- self-service cancellation now replaces the old dead-end (plan
  // §4 #3: "I'm out ... or cancelled if previously confirmed, with the
  // existing warning"). Reopening while confirmed still defaults to this
  // recap; picking "I'm out" from here drops straight to the cancellation
  // confirmation with the same warning copy the recap used to show.
  if (wasConfirmed && !showCancelFlow) {
    return (
      <Modal isOpen={isOpen} onClose={onClose} size="lg" title={unplacedIds.includes(participant.user_id) ? "You're down as coming" : "You're going"} data-status-modal-readonly>
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">
            You said you're in on{' '}
            {participant.confirmed_at
              ? formatInstantDay(participant.confirmed_at, deviceZone(), { year: true })
              : 'an earlier date'}
            .
          </p>
          {participant.confirmation_note && (
            <div className="rounded-card bg-[var(--surface-sunken)] p-4">
              <p className="text-meta font-medium text-[var(--text-secondary)]">Your note</p>
              <p className="break-words text-body text-[var(--text-primary)]">“{participant.confirmation_note}”</p>
            </div>
          )}
          <Banner tone="warn" title="Need to back out?">
            <div className="space-y-2">
              <p>You can cancel your place yourself below. The organiser is told if you do.</p>
              {bookedForYou}
            </div>
          </Banner>
          <Button
            variant="danger-quiet"
            fullWidth
            onClick={() => {
              setShowCancelFlow(true)
              setAnswer('out')
              setStep('review')
            }}
          >
            Can't make it: cancel my place
          </Button>
        </div>
      </Modal>
    )
  }

  const confirmedParticipants = participants.filter((p) => p.confirmation_status === 'confirmed' && p.user_id !== participant.user_id)
  const selectableParticipants = offerable(participants, participant.conditional_user_ids ?? []).filter((p) => p.user_id !== participant.user_id)

  const isCircularDependency = (userId: string): boolean => {
    const target = participants.find((p) => p.user_id === userId)
    return !!(
      target?.confirmation_status === 'conditional' &&
      target.conditional_user_ids?.includes(participant.user_id)
    )
  }

  const toggleUser = (userId: string) => {
    setConditionalUserIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]))
  }

  // Tapping an answer moves on: there is no "Next", and nothing is saved until the next screen's button.
  const chooseAnswer = (value: RsvpAnswer) => {
    setAnswer(value)
    setStep(value === 'cant-say-yet' ? 'not-sure' : 'review')
  }

  const dateMissing =
    answer === 'cant-say-yet' && waitDate && conditionalDate && conditionalDate < todayLocal() ? { text: 'Pick today or a later day.', field: 'conditional-date' } : null
  const termsMissing = status === 'confirmed' && !agreedToTerms ? { text: "Tick the box to say you understand.", field: 'rsvp-agree' } : null

  const handleBack = () => {
    if (step === 'review' && offer && opened.offer) setStep('offer')
    else setStep('answer')
  }

  const handleSubmit = async () => {
    // The button says what is missing; this keeps any other way in from saving without the tick.
    if (status === 'confirmed' && !agreedToTerms) return

    submitting.current = true
    try {
      const outcome = await updateStatus.mutateAsync({
        tripId,
        userId: participant.user_id,
        status,
        note: note.trim() || null,
        conditionalType: status === 'conditional' ? conditionalType : 'none',
        conditionalDate: status === 'conditional' && waitDate ? conditionalDate || null : null,
        conditionalUserIds: status === 'conditional' && waitPeople && conditionalUserIds.length ? conditionalUserIds : null,
      })

      // Reconciliation: the capacity trigger decides, so the message comes from the reply the database stored (read back after the write),
      // not from what this screen predicted.
      showToast(rsvpOutcomeToast(status, outcome?.status, participant.confirmation_status === 'waitlist'))
      clearDraft()
      setShowCancelFlow(false)
      onClose()
    } catch (err) {
      submitting.current = false
      showToast({ type: 'error', message: "Couldn't save your reply", description: friendlyMessage(err) })
    }
  }

  // Editing an existing reply (the form is prefilled from it on purpose): say so in the title.
  const hasExistingReply = (!!participant?.confirmation_status && participant.confirmation_status !== 'pending') || !!participant?.confirmation_note
  const offerReply = !!offer && !!opened.offer
  const stepTitles: Record<Step, string> = {
    offer: "There's a place for you",
    answer: hasExistingReply ? 'Change my reply' : RSVP_PROMPT,
    'not-sure': RSVP_BUTTON_LABELS['cant-say-yet'],
    review: status === 'cancelled' ? 'Cancel my place' : offerReply && answer === 'in' ? 'Take the place' : offerReply && answer === 'out' ? 'No thanks' : 'Check your reply',
  }

  const when = !trip
    ? ''
    : datesUndecided(trip)
      ? `${trip.name}. The dates aren't decided yet. You can change your reply once they are.`
      : `${trip.name}, ${formatDateRange(trip.start_date, trip.end_date)}.`
  const tripLine = trip ? [when, replyByText].filter(Boolean).join(' ') : null
  const nameOf = (p: ParticipantWithUser) => personName(p.user)
  const peopleShown = selectableParticipants.filter((p) => p.confirmation_status !== 'confirmed' || conditionalUserIds.includes(p.user_id))

  const footer =
    shownStep === 'answer' || shownStep === 'offer' ? undefined : (
      // at large text the two go one above the other rather than break a word
      <div className="flex flex-wrap items-start justify-between gap-3 [&>span]:flex-1 [&>span]:basis-[8em]">
        <Button variant="secondary" onClick={handleBack} disabled={updateStatus.isPending}>
          Back
        </Button>
        {shownStep === 'not-sure' && (
          <Button write onClick={handleSubmit} isLoading={updateStatus.isPending} missing={dateMissing}>
            Save
          </Button>
        )}
        {shownStep === 'review' && (
          <Button write onClick={handleSubmit} isLoading={updateStatus.isPending} missing={termsMissing} variant={status === 'cancelled' ? 'danger' : 'primary'}>
            {status === 'cancelled'
              ? 'Cancel my place'
              : status === 'confirmed'
                ? offerReply
                  ? 'Take the place'
                  : RSVP_BUTTON_LABELS.in
                : offerReply && answer === 'out'
                  ? 'No thanks'
                  : 'Save reply'}
          </Button>
        )}
      </div>
    )

  const noteField = (
    <div>
      <TextArea label="Add a note (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} showCount />
      <p className="text-meta text-[var(--text-muted)]">{NOTE_IS_SHARED}</p>
    </div>
  )

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title={stepTitles[step]} footer={footer}>
      <div className="space-y-4">
        {changedElsewhere && (
          <Banner tone="warn" role="status">
            Your reply was changed while you had this open. It now says {rsvpStatusLabel(current?.confirmation_status)}. Saving here replaces it.
          </Banner>
        )}
        {offerEnded && (
          <Banner tone="warn" role="status">
            That offer has ended. You're still on the waitlist.
          </Banner>
        )}

        {wasConfirmed && shownStep !== 'review' && (
          <Banner tone="warn">You're currently going: continuing will cancel your place. {BOOKED_COSTS_STAND}</Banner>
        )}

        {capacityWillWaitlist && shownStep !== 'answer' && shownStep !== 'offer' && (
          <Banner tone="warn">
            {participant.confirmation_status === 'waitlist'
              ? "No place is free for you yet, so you'll stay on the waitlist. If a place is offered to you, you'll have 48 hours to take it."
              : "The trip is full, so you'll go on the waitlist. If a place is offered to you, you'll have 48 hours to take it."}
          </Banner>
        )}

        {shownStep === 'offer' && offer && (
          <div className="space-y-4">
            <p className="text-body text-[var(--text-primary)]">Say by {formatDeadline(offer, zone, { now, viewerTz: deviceZone() })}. After that it goes to the next person.</p>
            <Button fullWidth onClick={() => chooseAnswer('in')}>
              Take the place
            </Button>
            <div className="space-y-2">
              <Button fullWidth variant="secondary" onClick={() => chooseAnswer('out')}>
                No thanks
              </Button>
              <p className="text-center text-meta text-[var(--text-muted)]">You'll leave the waitlist.</p>
            </div>
          </div>
        )}

        {/* Step: the three big answers */}
        {shownStep === 'answer' && (
          <div className="space-y-3">
            {tripLine && <p className="text-body text-[var(--text-primary)]">{tripLine}</p>}
            {lateNote && <p className="text-meta text-[var(--text-secondary)]">{LATE_REPLY_NOTE}</p>}
            <p className="text-body font-semibold text-[var(--text-primary)]">Nothing is saved until you confirm on the next screen.</p>
            {rsvpAnswerOptions(!!capacityLimit, committed ? SHARE_STANDS : 'The group will count on you.').map((option) => {
              const blocked = option.value === 'in' && inBlocked
              return (
                <OptionCard
                  key={option.value}
                  kind="go"
                  selected={answer === option.value && !blocked}
                  disabled={blocked}
                  onClick={() => chooseAnswer(option.value)}
                  title={option.label}
                  // What "I'm in" commits to is about money: it is read at the body size.
                  meta={blocked && inBlockedText ? inBlockedText : option.value === 'in' ? <span className="block text-body">{option.description}</span> : option.description}
                />
              )
            })}
          </div>
        )}

        {/* "Not sure yet": one screen, everything on it optional */}
        {shownStep === 'not-sure' && (
          <div className="space-y-4">
            <div role="group" aria-labelledby="rsvp-waiting-label" className="space-y-2">
              <p id="rsvp-waiting-label" className="text-body font-medium text-[var(--text-primary)]">
                What are you waiting on? <span className="font-normal text-[var(--text-muted)]">(optional)</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Chip selected={waitDate} onClick={() => updateField('waitDate', !waitDate)}>
                  A date
                </Chip>
                <Chip selected={waitPeople} onClick={() => updateField('waitPeople', !waitPeople)}>
                  Someone else
                </Chip>
              </div>
            </div>

            {waitDate && (
              <Input
                id="conditional-date"
                label="I'll know by this date (optional)"
                type="date"
                value={conditionalDate}
                onChange={(e) => setConditionalDate(e.target.value)}
                min={todayLocal()}
              />
            )}

            {waitPeople && (
              <div id="rsvp-people" role="group" aria-labelledby="rsvp-people-label" className="space-y-3">
                <p id="rsvp-people-label" className="text-body font-medium text-[var(--text-primary)]">
                  I'll say I'm in once these people are in (optional)
                </p>
                {confirmedParticipants.length > 0 && (
                  <Note>{`Already going: ${confirmedParticipants.map(nameOf).join(', ')}`}</Note>
                )}
                {peopleShown.map((p) => {
                  const isSelected = conditionalUserIds.includes(p.user_id)
                  const circular = isCircularDependency(p.user_id)
                  return (
                    <OptionCard
                      key={p.user_id}
                      kind="many"
                      selected={isSelected}
                      disabled={p.confirmation_status === 'confirmed'}
                      onClick={() => toggleUser(p.user_id)}
                      title={nameOf(p)}
                      meta={
                        circular && isSelected
                          ? `${nameOf(p)} is also waiting on you: neither of you will be marked Going until one of you decides.`
                          : circular
                            ? 'Waiting on you'
                            : rsvpStatusLabel(p.confirmation_status)
                      }
                    />
                  )
                })}
              </div>
            )}

            {noteField}
          </div>
        )}

        {/* Step: review */}
        {shownStep === 'review' && (
          <div className="space-y-4">
            {offerReply && answer === 'in' && offer && (
              <p className="text-body text-[var(--text-primary)]">The place is yours if you say by {formatDeadline(offer, zone, { now, viewerTz: deviceZone() })}.</p>
            )}
            {status === 'confirmed' && (
              <div className="rounded-card bg-[var(--surface-warn-soft)] p-4 text-[var(--text-primary)]">
                <h3 className="mb-2 text-heading">What "I'm in" means</h3>
                {tracking && trip?.confirmation_message && (
                  <div className="mb-3 space-y-2 break-words text-body">
                    <ReactMarkdown remarkPlugins={[remarkBreaks]}>{trip.confirmation_message}</ReactMarkdown>
                  </div>
                )}
                <ul className="space-y-2 text-body">
                  {costLine && (
                    <li>
                      <strong>{costLine.label}</strong> {costLine.figure} {costLine.note}
                    </li>
                  )}
                  {committed && <li>{SHARE_STANDS}</li>}
                  {replyByText && <li>{replyByText}</li>}
                  {lateNote && <li>{LATE_REPLY_NOTE}</li>}
                </ul>
                <div className="mt-3 border-t border-[var(--border-default)] pt-3">
                  <CheckRow id="rsvp-agree" type="checkbox" checked={agreedToTerms} onChange={setAgreedToTerms} title={<span className="font-medium">I understand this and I'm in.</span>} />
                </div>
              </div>
            )}

            {status === 'cancelled' && (
              <Banner tone="danger" title="You're cancelling your place">
                <div className="space-y-2">
                  {bookedForYou}
                  <p>This cannot be undone from here.</p>
                </div>
              </Banner>
            )}

            {offerReply && answer === 'out' ? (
              <p className="text-body text-[var(--text-primary)]">You'll leave the waitlist.</p>
            ) : (
              <div className="space-y-2 rounded-card bg-[var(--surface-sunken)] p-4">
                <p className="text-meta font-medium text-[var(--text-secondary)]">Your reply</p>
                <ConfirmationStatusBadge status={status} size="md" />
              </div>
            )}

            {noteField}
          </div>
        )}
      </div>

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />
    </Modal>
  )
}
