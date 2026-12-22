import { useEffect, useState } from 'react'
import {
  Modal,
  Button,
  TextArea,
  Badge,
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
import { deviceZone, formatInstantDay, todayLocal } from '../../../lib/time'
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
import { formatReplyByDate } from '../lib/replyBy'
import { joinBlockedByWaitlist, PLACE_HELD_TEXT, tripPlaces } from '../lib/rsvpStanding'
import { statusAfterImIn, toRulePeople } from '../lib/capacityRule'
import { rsvpOutcomeToast } from '../lib/rsvpOutcome'
import { RSVP_PROMPT, RSVP_BUTTON_LABELS } from '../lib/rsvpLabels'

// ============================================================================
// CONFIG
// ============================================================================

/**
 * RSVP: three human answers over seven statuses (UX_REDESIGN.md Part 4).
 * The participant-facing choice is ALWAYS one of these three big answers —
 * waitlist/pending are system states and never appear as choices here (see
 * ../lib/rsvpAnswers.ts for the full status mapping + rationale). Organizer
 * views (ParticipantList/DependencyGraph/WaitlistPanel) are untouched and
 * keep full 7-status fidelity — this is presentation-layer only, same
 * table, same enum.
 */
function rsvpAnswerOptions(hasCapacityLimit: boolean): Array<{ value: RsvpAnswer; emoji: string; label: string; description: string }> {
  return [
  {
    value: 'in',
    emoji: '✅',
    label: RSVP_BUTTON_LABELS.in,
    description:
      "The organiser will book for you, and some of it is non-refundable. You're responsible for your share of those costs, even if you drop out later.",
  },
  {
    value: 'cant-say-yet',
    emoji: '🤔',
    label: RSVP_BUTTON_LABELS['cant-say-yet'],
    description: `No commitment. Nothing is booked for you yet.${hasCapacityLimit ? ' You may lose your place if spots fill.' : ''}`,
  },
  {
    value: 'out',
    emoji: '❌',
    label: RSVP_BUTTON_LABELS.out,
    description: "I can't join this trip. Thanks for the invite!",
  },
  ]
}

const WAITING_ON_OPTIONS: Array<{ value: WaitingOnAnswer; label: string; description: string }> = [
  { value: 'date', label: 'A specific date', description: "I'll know by a certain date" },
  { value: 'someone', label: 'Someone else', description: "I'll say I'm in once specific people are in" },
  { value: 'both', label: 'Both', description: 'A date AND specific people' },
  { value: 'just-thinking', label: 'Just thinking it over', description: "Nothing specific — I just need more time" },
]

const COMMITMENT_TERMS = [
  'The organiser will book on your behalf. Some bookings are non-refundable.',
  "You're responsible for your share of those costs, even if you drop out later.",
  'You may be let off only if the organiser can cancel, or someone takes your place.',
  'Travel insurance may cover some cancellations — ask the organiser.',
]

const BOOKED_COSTS_STAND = 'Costs already booked for you still stand. You stay responsible for your share unless the organiser can cancel or someone takes your place.'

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

  const [step, setStep] = useState<Step>('answer')
  const [validationError, setValidationError] = useState<string | null>(null)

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
      setStep('answer')
      setValidationError(null)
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
        <div className="space-y-5">
          <p className="text-sm text-[var(--text-secondary)]">
            You said you're in on{' '}
            {participant.confirmed_at
              ? formatInstantDay(participant.confirmed_at, deviceZone(), { year: true })
              : 'an earlier date'}
            .
          </p>
          {participant.confirmation_note && (
            <div className="bg-[var(--surface-sunken)] rounded-[var(--radius-md)] p-4">
              <p className="text-xs font-medium text-[var(--text-secondary)] mb-1">Your note</p>
              <p className="text-sm text-[var(--text-primary)] italic">"{participant.confirmation_note}"</p>
            </div>
          )}
          <div className="bg-[var(--surface-warn-soft)] border border-[var(--border-warn-soft)] rounded-[var(--radius-md)] p-4">
            <p className="text-sm font-semibold text-warn-900 mb-2">Need to back out?</p>
            <p className="text-sm text-[var(--text-warn)] mb-3">
              You can cancel your spot yourself below. The organiser is told either way. {BOOKED_COSTS_STAND}
            </p>
            <Button variant="danger" size="sm" onClick={() => setShowCancelFlow(true)}>
              Can't make it — cancel my spot
            </Button>
          </div>
          <div className="flex justify-end pt-2">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </Modal>
    )
  }

  const confirmedParticipants = participants.filter((p) => p.confirmation_status === 'confirmed' && p.user_id !== participant.user_id)
  const selectableParticipants = participants.filter((p) => p.user_id !== participant.user_id)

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

  const needsConditionDetail = answer === 'cant-say-yet' && (waitingOn === 'date' || waitingOn === 'someone' || waitingOn === 'both')

  const handleNext = () => {
    setValidationError(null)
    if (step === 'answer') {
      if (!answer) {
        setValidationError('Please choose one of the three options')
        return
      }
      if (answer === 'in' && inBlocked) {
        setValidationError(inBlockedText ?? null)
        return
      }
      if (answer === 'cant-say-yet') {
        setStep('waiting-on')
        return
      }
      setStep('review')
      return
    }
    if (step === 'waiting-on') {
      if (!waitingOn) {
        setValidationError('Please choose what you need to wait on')
        return
      }
      setStep(needsConditionDetail ? 'condition-detail' : 'review')
      return
    }
    if (step === 'condition-detail') {
      if ((waitingOn === 'date' || waitingOn === 'both') && !conditionalDate) {
        setValidationError('Please select a date')
        return
      }
      if ((waitingOn === 'someone' || waitingOn === 'both') && conditionalUserIds.length === 0) {
        setValidationError('Please select at least one person')
        return
      }
      setStep('review')
    }
  }

  const handleBack = () => {
    setValidationError(null)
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
    if (status === 'confirmed' && !agreedToTerms) {
      setValidationError("Please tick the box to confirm you understand before saying you're in")
      return
    }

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

  const stepperSteps =
    answer === 'cant-say-yet'
      ? needsConditionDetail
        ? [
            { key: 'answer', label: 'Answer' },
            { key: 'waiting-on', label: 'Waiting on' },
            { key: 'condition-detail', label: 'Details' },
            { key: 'review', label: 'Review' },
          ]
        : [
            { key: 'answer', label: 'Answer' },
            { key: 'waiting-on', label: 'Waiting on' },
            { key: 'review', label: 'Review' },
          ]
      : [
          { key: 'answer', label: 'Answer' },
          { key: 'review', label: 'Review' },
        ]

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title={stepTitles[step]}>
      <div className="space-y-5">
        <Stepper steps={stepperSteps} current={step} size="sm" />

        {validationError && (
          <div className="bg-[var(--surface-danger-soft)] border border-[var(--border-danger-soft)] text-[var(--text-danger-on-soft)] rounded-[var(--radius-md)] p-3 text-sm">
            {validationError}
          </div>
        )}

        {wasConfirmed && step !== 'review' && (
          <div className="bg-[var(--surface-warn-soft)] border-2 border-[var(--border-warn-soft)] rounded-[var(--radius-md)] p-3 text-sm text-[var(--text-warn-on-soft)]">
            You're currently going — continuing will cancel your spot. {BOOKED_COSTS_STAND}
          </div>
        )}

        {capacityWillWaitlist && (
          <div className="bg-[var(--surface-warn-soft)] border border-[var(--border-warn-soft)] rounded-[var(--radius-md)] p-3 text-sm text-[var(--text-warn-on-soft)]">
            {participant.confirmation_status === 'waitlist'
              ? "No place is free for you yet, so you'll stay on the waitlist. If a place is offered to you, you'll have 48 hours to take it."
              : "The trip is full, so you'll go on the waitlist. If a place is offered to you, you'll have 48 hours to take it."}
          </div>
        )}

        {/* Step: the three big answers */}
        {step === 'answer' && (
          <div className="space-y-2.5">
            {rsvpAnswerOptions(!!capacityLimit).map((option) => {
              const isSelected = answer === option.value
              const blocked = option.value === 'in' && inBlocked
              return (
                <button
                  key={option.value}
                  type="button"
                  disabled={blocked}
                  onClick={() => setAnswer(option.value)}
                  className={`w-full text-left p-4 rounded-[var(--radius-md)] border-2 transition-all press-scale ${
                    blocked ? 'opacity-60 cursor-not-allowed border-[var(--border-default)] bg-[var(--surface-raised)]' : isSelected ? 'border-accent-500 bg-[var(--surface-accent-soft)]' : 'border-[var(--border-default)] hover:border-[var(--border-subtle)] bg-[var(--surface-raised)]'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-xl" aria-hidden="true">
                      {option.emoji}
                    </span>
                    <h4 className="font-semibold text-[var(--text-primary)]">{option.label}</h4>
                  </div>
                  <p className="text-sm text-[var(--text-secondary)]">{blocked && inBlockedText ? inBlockedText : option.description}</p>
                </button>
              )
            })}
          </div>
        )}

        {/* Step: "Can't say yet" follow-up */}
        {step === 'waiting-on' && (
          <div className="space-y-2.5">
            <p className="text-sm text-[var(--text-secondary)]">No pressure — just tell us what's holding things up.</p>
            {WAITING_ON_OPTIONS.map((option) => {
              const isSelected = waitingOn === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setWaitingOn(option.value)}
                  className={`w-full text-left p-3 rounded-[var(--radius-md)] border-2 transition-all press-scale ${
                    isSelected ? 'border-accent-500 bg-[var(--surface-accent-soft)]' : 'border-[var(--border-default)] hover:border-[var(--border-subtle)] bg-[var(--surface-raised)]'
                  }`}
                >
                  <h4 className="font-medium text-[var(--text-primary)] mb-0.5">{option.label}</h4>
                  <p className="text-sm text-[var(--text-secondary)]">{option.description}</p>
                </button>
              )
            })}
          </div>
        )}

        {/* Step: condition detail (date / people pickers) */}
        {step === 'condition-detail' && (
          <div className="space-y-5">
            {(waitingOn === 'date' || waitingOn === 'both') && (
              <div>
                <label htmlFor="conditional-date" className="block text-sm font-medium text-[var(--text-primary)] mb-2">
                  I'll know by this date
                </label>
                <input
                  id="conditional-date"
                  type="date"
                  value={conditionalDate}
                  onChange={(e) => setConditionalDate(e.target.value)}
                  min={todayLocal()}
                  className="w-full px-3 py-2 border border-[var(--border-default)] rounded-[var(--radius-md)] bg-[var(--surface-raised)] focus:ring-2 focus:ring-accent-500 focus:border-transparent"
                />
              </div>
            )}

            {(waitingOn === 'someone' || waitingOn === 'both') && (
              <div>
                <label className="block text-sm font-medium text-[var(--text-primary)] mb-2">
                  I'll say I'm in once these people are in
                </label>
                {confirmedParticipants.length > 0 && (
                  <div className="mb-3 p-3 bg-[var(--surface-success-soft)] border border-[var(--border-success-soft)] rounded-[var(--radius-md)]">
                    <p className="text-xs font-medium text-[var(--text-success)] mb-2">Already going:</p>
                    <div className="flex flex-wrap gap-2">
                      {confirmedParticipants.map((p) => (
                        <Badge key={p.user_id} variant="success" size="sm">
                          {p.user?.full_name || p.user?.email}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                <div className="space-y-2 max-h-56 overflow-y-auto border border-[var(--border-default)] rounded-[var(--radius-md)] p-2">
                  {selectableParticipants.map((p) => {
                    const isSelected = conditionalUserIds.includes(p.user_id)
                    const isConfirmed = p.confirmation_status === 'confirmed'
                    const circular = isCircularDependency(p.user_id)
                    return (
                      <div key={p.user_id}>
                        <button
                          type="button"
                          onClick={() => !isConfirmed && toggleUser(p.user_id)}
                          disabled={isConfirmed}
                          className={`w-full flex items-center gap-3 p-2 rounded-[var(--radius-md)] transition-colors ${
                            isConfirmed ? 'opacity-50 cursor-not-allowed' : isSelected ? 'bg-[var(--surface-accent-soft)] border border-[var(--border-accent-soft)]' : 'hover:bg-[var(--surface-sunken)]'
                          }`}
                        >
                          <div className="flex-1 text-left">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[var(--text-primary)]">{p.user?.full_name || p.user?.email}</span>
                              {circular && (
                                <Badge variant="warning" size="sm">
                                  Circular
                                </Badge>
                              )}
                            </div>
                            <ConfirmationStatusBadge status={p.confirmation_status || 'pending'} size="sm" />
                          </div>
                          {isSelected && <span className="text-[var(--text-accent)] font-bold">✓</span>}
                        </button>
                        {circular && isSelected && (
                          <p className="mt-1 ml-3 text-xs text-[var(--text-warn)]">
                            {p.user?.full_name || p.user?.email} is also waiting on you — neither of you will be marked Going
                            until one of you decides independently.
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step: review */}
        {step === 'review' && (
          <div className="space-y-5">
            {status === 'confirmed' && (
              <div className="bg-[var(--surface-warn-soft)] border-2 border-[var(--border-warn-soft)] rounded-[var(--radius-md)] p-4">
                <h3 className="text-sm font-semibold text-warn-900 mb-2">What "I'm in" means</h3>
                {trip?.confirmation_enabled === true && trip.confirmation_message && (
                  <div className="mb-3 prose prose-sm max-w-none text-warn-900">
                    <ReactMarkdown remarkPlugins={[remarkBreaks]}>{trip.confirmation_message}</ReactMarkdown>
                  </div>
                )}
                <ul className="space-y-1.5 text-sm text-warn-900">
                  {costLine && (
                    <li>
                      <strong>{costLine.label}</strong> {costLine.figure} {costLine.note}
                    </li>
                  )}
                  {trip?.confirmation_enabled === true && trip.confirmation_deadline && (
                    <li>
                      Reply by {formatReplyByDate(trip.confirmation_deadline, trip)}.
                    </li>
                  )}
                  {COMMITMENT_TERMS.map((term) => (
                    <li key={term}>{term}</li>
                  ))}
                </ul>
                <label className="flex items-start gap-3 mt-4 pt-4 border-t border-warn-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={agreedToTerms}
                    onChange={(e) => setAgreedToTerms(e.target.checked)}
                    className="mt-1 w-5 h-5 accent-warn-600"
                  />
                  <span className="text-sm font-medium text-warn-900">
                    I understand this and I'm in.
                  </span>
                </label>
              </div>
            )}

            {status === 'cancelled' && (
              <div className="bg-[var(--surface-danger-soft)] border-2 border-[var(--border-danger-soft)] rounded-[var(--radius-md)] p-4">
                <h3 className="text-sm font-semibold text-[var(--text-danger)] mb-1">You're cancelling your spot</h3>
                <p className="text-sm text-[var(--text-danger)]">
                  {BOOKED_COSTS_STAND} This cannot be undone from here.
                </p>
              </div>
            )}

            <div className="bg-[var(--surface-sunken)] rounded-[var(--radius-md)] p-4 space-y-3">
              <div>
                <p className="text-sm font-medium text-[var(--text-secondary)] mb-1">Your answer</p>
                <ConfirmationStatusBadge status={status} size="md" />
              </div>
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

        {/* Footer */}
        <div className="flex gap-3 justify-between w-full pt-4 border-t border-[var(--border-subtle)]">
          <div>
            {step !== 'answer' && (
              <Button variant="outline" onClick={handleBack} disabled={updateStatus.isPending}>
                Back
              </Button>
            )}
          </div>
          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => {
                setShowCancelFlow(false)
                handleClose()
              }}
              disabled={updateStatus.isPending}
            >
              Cancel
            </Button>
            {step !== 'review' ? (
              <Button onClick={handleNext}>Next</Button>
            ) : (
              <Button onClick={handleSubmit} isLoading={updateStatus.isPending} variant={status === 'cancelled' ? 'danger' : 'primary'}>
                {status === 'confirmed' ? RSVP_BUTTON_LABELS.in : status === 'cancelled' ? 'Cancel my spot' : 'Save answer'}
              </Button>
            )}
          </div>
        </div>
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
