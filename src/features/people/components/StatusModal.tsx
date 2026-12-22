import { useEffect, useState } from 'react'
import { offerable } from '../../../lib/deletedMember'
import {
  Modal,
  Banner,
  Button,
  Input,
  OptionCard,
  TextArea,
  ConfirmationStatusBadge,
  ConditionalDependencyDisplay,
  useToast,
  Stepper,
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
import { deviceZone, formatDateRange, formatInstantDay, todayLocal } from '../../../lib/time'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import {
  resolveImIn,
  resolveCantSayYet,
  resolveImOut,
  answerFromStatus,
  waitingOnFromStatus,
  type RsvpAnswer,
  type WaitingOnAnswer,
} from '../lib/rsvpAnswers'
import { buildRsvpCostLine } from '../lib/roughCost'
import { replyByWords } from '../lib/peopleWords'
import { personName } from '../lib/personName'
import { joinBlockedByWaitlist, PLACE_HELD_TEXT, tripPlaces } from '../lib/rsvpStanding'
import { statusAfterImIn, toRulePeople } from '../lib/capacityRule'
import { rsvpOutcomeToast } from '../lib/rsvpOutcome'
import { RSVP_PROMPT, RSVP_BUTTON_LABELS, rsvpStatusLabel } from '../lib/rsvpLabels'
import { BOOKED_COSTS_STAND, COMMITMENT_TERMS, IM_IN_MEANS } from '../lib/rsvpTerms'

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
function rsvpAnswerOptions(hasCapacityLimit: boolean): Array<{ value: RsvpAnswer; label: string; description: string }> {
  return [
    { value: 'in', label: RSVP_BUTTON_LABELS.in, description: IM_IN_MEANS },
    { value: 'cant-say-yet', label: RSVP_BUTTON_LABELS['cant-say-yet'], description: hasCapacityLimit ? "Your place isn't held." : 'Nothing is booked for you yet.' },
    { value: 'out', label: RSVP_BUTTON_LABELS.out, description: "The group won't count on you." },
  ]
}

const WAITING_ON_OPTIONS: Array<{ value: WaitingOnAnswer; label: string; description: string }> = [
  { value: 'date', label: 'A specific date', description: "I'll know by a certain date" },
  { value: 'someone', label: 'Someone else', description: "I'll say I'm in once specific people are in" },
  { value: 'both', label: 'Both', description: 'A date AND specific people' },
  { value: 'just-thinking', label: 'Just thinking it over', description: "Nothing specific — I just need more time" },
]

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
  /** The step-1 human answer. Null until the participant picks one (or one is inferred from an existing record on open). */
  answer: RsvpAnswer | null
  /** The "Can't say yet" follow-up choice. */
  waitingOn: WaitingOnAnswer | null
  conditionalDate: string
  conditionalUserIds: string[]
  note: string
  agreedToTerms: boolean
}

function seedFromParticipant(participant: ParticipantWithUser | null, initialAnswer?: RsvpAnswer): StatusFormValues {
  const status = (participant?.confirmation_status as ConfirmationStatus) || 'pending'
  const conditionalType = (participant?.conditional_type as ConditionalType) || 'none'
  return {
    answer: initialAnswer ?? answerFromStatus(status),
    waitingOn: initialAnswer ? null : waitingOnFromStatus(status, conditionalType),
    conditionalDate: participant?.conditional_date || '',
    conditionalUserIds: participant?.conditional_user_ids || [],
    note: participant?.confirmation_note || '',
    agreedToTerms: false,
  }
}

/** Resolves the form's current answer/waitingOn selection into the actual status + conditionalType to write. */
function resolveStatus(values: StatusFormValues, wasConfirmed: boolean): { status: ConfirmationStatus; conditionalType: ConditionalType } {
  if (values.answer === 'in') return resolveImIn()
  if (values.answer === 'out') return resolveImOut(wasConfirmed)
  if (values.answer === 'cant-say-yet' && values.waitingOn) return resolveCantSayYet(values.waitingOn)
  return { status: 'pending', conditionalType: 'none' }
}

type Step = 'answer' | 'waiting-on' | 'condition-detail' | 'review'

/** Opened with an answer already given (Today's "I'm in"), the sheet starts at the second step. A held place keeps "I'm in" on the first, which says why. */
function firstStep(initialAnswer: RsvpAnswer | undefined, inBlocked: boolean): Step {
  if (!initialAnswer || (initialAnswer === 'in' && inBlocked)) return 'answer'
  return initialAnswer === 'cant-say-yet' ? 'waiting-on' : 'review'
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
  const { data: trip } = useTrip(tripId)
  const costLine = buildRsvpCostLine(trip, yourCostText, roughConversion)
  // A freed place is being offered to the waitlist first: "I'm in" would jump the queue.
  // Applies to anyone who is not going and not already queued (undecided, declined or cancelled).
  const inBlocked = !!trip && trip.confirmation_enabled === true && joinBlockedByWaitlist(participant?.confirmation_status, tripPlaces(trip, participants))
  const inBlockedText = inBlocked ? PLACE_HELD_TEXT : null
  const updateStatus = useUpdateConfirmationStatus(tripId)
  const { showToast } = useToast()

  const [step, setStep] = useState<Step>(() => firstStep(initialAnswer, inBlocked))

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
  const { answer, waitingOn, conditionalDate, conditionalUserIds, note, agreedToTerms } = values

  const setAnswer = (v: RsvpAnswer) => updateField('answer', v)
  const setWaitingOn = (v: WaitingOnAnswer) => updateField('waitingOn', v)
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
      setStep(firstStep(initialAnswer, inBlocked))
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

  if (!participant) return null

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
      <Modal isOpen={isOpen} onClose={onClose} size="lg" title="You're going" data-status-modal-readonly>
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
            You can cancel your spot yourself below. The organiser is told either way. {BOOKED_COSTS_STAND}
          </Banner>
          <Button variant="danger-quiet" fullWidth onClick={() => setShowCancelFlow(true)}>
            Can't make it: cancel my spot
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

  const needsDetail = (w: WaitingOnAnswer | null) => w === 'date' || w === 'someone' || w === 'both'
  const needsConditionDetail = answer === 'cant-say-yet' && needsDetail(waitingOn)

  // Tapping an answer moves on: there is no "Next" on the two card steps, and nothing is saved until the review.
  const chooseAnswer = (value: RsvpAnswer) => {
    setAnswer(value)
    setStep(value === 'cant-say-yet' ? 'waiting-on' : 'review')
  }
  const chooseWaitingOn = (value: WaitingOnAnswer) => {
    setWaitingOn(value)
    setStep(needsDetail(value) ? 'condition-detail' : 'review')
  }

  const detailMissing =
    (waitingOn === 'date' || waitingOn === 'both') && !conditionalDate
      ? { text: 'Choose a date.', field: 'conditional-date' }
      : (waitingOn === 'date' || waitingOn === 'both') && conditionalDate < todayLocal()
        ? { text: 'Pick today or a later day.', field: 'conditional-date' }
        : (waitingOn === 'someone' || waitingOn === 'both') && conditionalUserIds.length === 0
        ? { text: 'Choose at least one person.', field: 'rsvp-people' }
        : null
  const termsMissing = status === 'confirmed' && !agreedToTerms ? { text: "Tick the box to say you understand.", field: 'rsvp-agree' } : null

  const handleBack = () => {
    if (step === 'review') {
      if (answer === 'cant-say-yet') setStep(needsConditionDetail ? 'condition-detail' : 'waiting-on')
      else setStep('answer')
    } else if (step === 'condition-detail') {
      setStep('waiting-on')
    } else if (step === 'waiting-on') {
      setStep('answer')
    }
  }

  const handleSubmit = async () => {
    // The button says what is missing; this keeps any other way in from saving without the tick.
    if (status === 'confirmed' && !agreedToTerms) return

    try {
      const outcome = await updateStatus.mutateAsync({
        tripId,
        userId: participant.user_id,
        status,
        note: note.trim() || null,
        conditionalType: status === 'conditional' ? conditionalType : 'none',
        conditionalDate: status === 'conditional' ? conditionalDate || null : null,
        conditionalUserIds: status === 'conditional' ? (conditionalUserIds.length ? conditionalUserIds : null) : null,
      })

      // Reconciliation: the capacity trigger decides, so the message comes from the reply the database stored (read back after the write),
      // not from what this screen predicted.
      showToast(rsvpOutcomeToast(status, outcome?.status, participant.confirmation_status === 'waitlist'))
      clearDraft()
      setShowCancelFlow(false)
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save your answer", description: (err as Error).message })
    }
  }

  // Editing an existing reply (the form is prefilled from it on purpose): say so in the title.
  const hasExistingReply = (!!participant?.confirmation_status && participant.confirmation_status !== 'pending') || !!participant?.confirmation_note
  const stepTitles: Record<Step, string> = {
    answer: hasExistingReply ? 'Update my answer' : RSVP_PROMPT,
    'waiting-on': "What are you waiting on?",
    'condition-detail': 'A few more details',
    review: 'Review your answer',
  }

  const stepperSteps = [
    { key: 'answer', label: 'Answer' },
    { key: 'waiting-on', label: 'Waiting on' },
    ...(needsConditionDetail ? [{ key: 'condition-detail', label: 'Details' }] : []),
    { key: 'review', label: 'Review' },
  ]

  const tripLine = trip
    ? [`${trip.name}, ${formatDateRange(trip.start_date, trip.end_date)}.`, trip.confirmation_deadline ? `${replyByWords(trip.confirmation_deadline, trip)}`.replace(/\.?$/, '.') : null]
        .filter(Boolean)
        .join(' ')
    : null
  const nameOf = (p: ParticipantWithUser) => personName(p.user)
  const peopleShown = selectableParticipants.filter((p) => p.confirmation_status !== 'confirmed' || conditionalUserIds.includes(p.user_id))

  const footer =
    step === 'answer' ? undefined : (
      <div className="flex items-start justify-between gap-3">
        <Button variant="secondary" onClick={handleBack} disabled={updateStatus.isPending}>
          Back
        </Button>
        {step === 'condition-detail' && (
          <Button missing={detailMissing} onClick={() => setStep('review')}>
            Next
          </Button>
        )}
        {step === 'review' && (
          <Button onClick={handleSubmit} isLoading={updateStatus.isPending} missing={termsMissing} variant={status === 'cancelled' ? 'danger' : 'primary'}>
            {status === 'confirmed' ? RSVP_BUTTON_LABELS.in : status === 'cancelled' ? 'Cancel my spot' : 'Save answer'}
          </Button>
        )}
      </div>
    )

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title={stepTitles[step]} footer={footer}>
      <div className="space-y-4">
        {/* Only the "not sure" path is long enough to need a map of itself. */}
        {answer === 'cant-say-yet' && step !== 'answer' && <Stepper steps={stepperSteps} current={step} size="sm" />}

        {wasConfirmed && step !== 'review' && (
          <Banner tone="warn">You're currently going: continuing will cancel your spot. {BOOKED_COSTS_STAND}</Banner>
        )}

        {capacityWillWaitlist && step !== 'answer' && (
          <Banner tone="warn">
            {participant.confirmation_status === 'waitlist'
              ? "No place is free for you yet, so you'll stay on the waitlist. If a place is offered to you, you'll have 48 hours to take it."
              : "The trip is full, so you'll go on the waitlist. If a place is offered to you, you'll have 48 hours to take it."}
          </Banner>
        )}

        {/* Step: the three big answers */}
        {step === 'answer' && (
          <div className="space-y-3">
            {tripLine && <p className="text-body text-[var(--text-primary)]">{tripLine}</p>}
            <p className="text-body font-semibold text-[var(--text-primary)]">Tap an answer to see what happens next. Nothing is saved until you confirm there.</p>
            {rsvpAnswerOptions(!!capacityLimit).map((option) => {
              const blocked = option.value === 'in' && inBlocked
              return (
                <OptionCard
                  key={option.value}
                  kind="go"
                  selected={answer === option.value && !blocked}
                  disabled={blocked}
                  onClick={() => chooseAnswer(option.value)}
                  title={option.label}
                  // What "I'm in" commits to is a full sentence about money: it is read at the body size.
                  meta={blocked && inBlockedText ? inBlockedText : option.value === 'in' ? <span className="block text-body">{option.description}</span> : option.description}
                />
              )
            })}
          </div>
        )}

        {/* Step: "Not sure yet" follow-up */}
        {step === 'waiting-on' && (
          <div className="space-y-3">
            <p className="text-body text-[var(--text-secondary)]">No pressure. What's holding things up?</p>
            {WAITING_ON_OPTIONS.map((option) => (
              <OptionCard
                key={option.value}
                kind="go"
                selected={waitingOn === option.value}
                onClick={() => chooseWaitingOn(option.value)}
                title={option.label}
                meta={option.description}
              />
            ))}
          </div>
        )}

        {/* Step: condition detail (date / people pickers) */}
        {step === 'condition-detail' && (
          <div className="space-y-4">
            {(waitingOn === 'date' || waitingOn === 'both') && (
              <Input
                id="conditional-date"
                label="I'll know by this date"
                type="date"
                value={conditionalDate}
                onChange={(e) => setConditionalDate(e.target.value)}
                min={todayLocal()}
              />
            )}

            {(waitingOn === 'someone' || waitingOn === 'both') && (
              <div id="rsvp-people" tabIndex={-1} role="group" aria-labelledby="rsvp-people-label" className="space-y-3">
                <p id="rsvp-people-label" className="text-body font-medium text-[var(--text-primary)]">
                  I'll say I'm in once these people are in
                </p>
                {confirmedParticipants.length > 0 && (
                  <p className="text-meta text-[var(--text-secondary)]">Already going: {confirmedParticipants.map(nameOf).join(', ')}</p>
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
          </div>
        )}

        {/* Step: review */}
        {step === 'review' && (
          <div className="space-y-4">
            {status === 'confirmed' && (
              <div className="rounded-card bg-[var(--surface-warn-soft)] p-4 text-[var(--text-primary)]">
                <h3 className="mb-2 text-heading">What "I'm in" means</h3>
                {trip?.confirmation_enabled === true && trip.confirmation_message && (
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
                  {trip?.confirmation_enabled === true && trip.confirmation_deadline && <li>{`${replyByWords(trip.confirmation_deadline, trip)}`.replace(/\.?$/, '.')}</li>}
                  {COMMITMENT_TERMS.map((term) => (
                    <li key={term}>{term}</li>
                  ))}
                </ul>
                <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 border-t border-[var(--border-default)] pt-3">
                  <input
                    id="rsvp-agree"
                    type="checkbox"
                    checked={agreedToTerms}
                    onChange={(e) => setAgreedToTerms(e.target.checked)}
                    className="h-6 w-6 shrink-0 accent-[var(--action)]"
                  />
                  <span className="text-body font-medium">I understand this and I'm in.</span>
                </label>
              </div>
            )}

            {status === 'cancelled' && (
              <Banner tone="danger" title="You're cancelling your spot">
                {BOOKED_COSTS_STAND} This cannot be undone from here.
              </Banner>
            )}

            <div className="space-y-2 rounded-card bg-[var(--surface-sunken)] p-4">
              <p className="text-meta font-medium text-[var(--text-secondary)]">Your answer</p>
              <ConfirmationStatusBadge status={status} size="md" />
              {status === 'conditional' && conditionalType !== 'none' && (
                <ConditionalDependencyDisplay
                  conditionalType={conditionalType}
                  conditionalDate={conditionalDate}
                  conditionalUserIds={conditionalUserIds}
                  participants={participants.map((p) => ({
                    user_id: p.user_id,
                    confirmation_status: p.confirmation_status ?? undefined,
                    user: p.user ? { id: p.user.id, full_name: p.user.full_name ?? undefined, email: p.user.email ?? undefined, avatar_data: p.user.avatar_data } : undefined,
                  }))}
                  size="sm"
                />
              )}
            </div>

            <TextArea
              label="Add a note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Let everyone know why, or any other details..."
              rows={3}
              maxLength={500}
              showCount
            />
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
