import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import { Modal, Button, Input, TextArea, Select, SheetForm, useToast } from '../../../components/ui'
import { useTrip, useUpdateTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useResetConfirmations, useMoveWaitlistToPending } from '../../../lib/queries/useConfirmations'
import { confirmationSettingsPatch, waitlistOnTrackingOffQuestion } from '../lib/settingsPatch'
import { ResetConfirmationsSheet } from './ResetConfirmationsSheet'
import { looksLikeWebAddress } from '../lib/linkField'
import { ROUGH_COST_LABEL, ROUGH_COST_HELP } from '../lib/roughCost'
import { countResettableConfirmations, describeResetCount } from '../lib/resetConfirmations'
import { useFormDraft } from '../../../lib/forms/useFormDraft'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import { ConfirmDiscardSheet } from '../../../components/ui'
import { replyByDate, replyByInstant, tripZone } from '../../../lib/time'
import { useSubmitGuard } from '../../../lib/submitGuard'

const CURRENCY_OPTIONS = ['GBP', 'EUR', 'USD', 'JPY', 'CHF', 'AUD', 'CAD'].map((c) => ({ value: c, label: c }))

interface ConfirmationSettingsSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  isOrganizer: boolean
}

interface SettingsFormValues {
  confirmationEnabled: boolean
  confirmationMessage: string
  estimatedCost: string
  currency: string
  fullCostLink: string
  capacityLimit: string
  confirmationDeadline: string
  showPreview: boolean
}

const EMPTY_VALUES: SettingsFormValues = {
  confirmationEnabled: false,
  confirmationMessage: '',
  estimatedCost: '',
  currency: 'GBP',
  fullCostLink: '',
  capacityLimit: '',
  confirmationDeadline: '',
  showPreview: false,
}

/**
 * Organizer confirmation-settings sheet, ported from the legacy
 * ConfirmationSettingsPanel onto the new ui kit as a Modal sheet rather
 * than an always-visible panel. Fields map 1:1 onto the trips columns:
 * confirmation_enabled, confirmation_message, estimated_accommodation_cost
 * + accommodation_cost_currency, full_cost_link, capacity_limit,
 * confirmation_deadline.
 */
export function ConfirmationSettingsSheet({ isOpen, onClose, tripId, isOrganizer }: ConfirmationSettingsSheetProps) {
  const { data: trip } = useTrip(tripId)
  const updateTrip = useUpdateTrip(tripId)
  const { showToast } = useToast()
  const guard = useSubmitGuard()
  // database.types.ts does not carry trips.time_zone until the coordinator regenerates it after the live apply
  const tz = tripZone(trip as unknown as { time_zone?: string | null } | null)
  const { data: participants } = useParticipants(tripId)
  const resetConfirmations = useResetConfirmations(tripId)
  const moveWaitlist = useMoveWaitlistToPending(tripId)
  const [moveWaitlistChoice, setMoveWaitlistChoice] = useState(true)
  const waitlistedCount = (participants ?? []).filter((p) => p.confirmation_status === 'waitlist').length
  const waitlistQuestion = waitlistOnTrackingOffQuestion(waitlistedCount)
  const [resetOpen, setResetOpen] = useState(false)
  const [linkError, setLinkError] = useState('')
  // Only meaningful when re-opening confirmation that was closed with answers still on file.
  const [reopenMode, setReopenMode] = useState<'keep' | 'fresh'>('keep')
  const existingCount = countResettableConfirmations(participants ?? [])
  const isReopening = !!trip && !trip.confirmation_enabled && existingCount > 0

  const draftKey = `confirmation-settings:${tripId}`
  // This sheet only ever edits the trip's existing confirmation settings
  // (no create mode) -- draft persistence is disabled so a stale autosave
  // from a previous open can never override the live trip record (Form &
  // Flow Standard §5.2).
  const { values, setValues, updateField, clearDraft } = useFormDraft<SettingsFormValues>(draftKey, EMPTY_VALUES, {
    enabled: false,
  })

  useEffect(() => {
    if (isOpen && trip) {
      setReopenMode('keep')
      setLinkError('')
      setValues({
        confirmationEnabled: trip.confirmation_enabled || false,
        confirmationMessage: trip.confirmation_message || '',
        estimatedCost: trip.estimated_accommodation_cost?.toString() || '',
        currency: trip.accommodation_cost_currency || 'GBP',
        fullCostLink: trip.full_cost_link || '',
        capacityLimit: trip.capacity_limit?.toString() || '',
        confirmationDeadline: replyByDate(trip.confirmation_deadline, tz) ?? '',
        showPreview: false,
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, trip?.id])

  const seedForDirtyCheck: SettingsFormValues = trip
    ? {
        confirmationEnabled: trip.confirmation_enabled || false,
        confirmationMessage: trip.confirmation_message || '',
        estimatedCost: trip.estimated_accommodation_cost?.toString() || '',
        currency: trip.accommodation_cost_currency || 'GBP',
        fullCostLink: trip.full_cost_link || '',
        capacityLimit: trip.capacity_limit?.toString() || '',
        confirmationDeadline: replyByDate(trip.confirmation_deadline, tz) ?? '',
        showPreview: values.showPreview,
      }
    : EMPTY_VALUES
  const isDirty = JSON.stringify(values) !== JSON.stringify(seedForDirtyCheck)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  if (!isOrganizer) return null

  const capacity = values.capacityLimit.trim()
  const missing =
    values.estimatedCost.trim() !== '' && !(Number(values.estimatedCost) >= 0)
      ? { text: 'The rough cost can’t be negative.', field: 'reply-tracking-cost' }
      : values.confirmationEnabled && capacity !== '' && !(Number.isInteger(Number(capacity)) && Number(capacity) > 0)
        ? { text: 'Capacity: a whole number, 1 or more.', field: 'reply-tracking-capacity' }
        : null

  const handleSave = async () => {
    if (missing) return
    if (values.confirmationEnabled) {
      if (values.fullCostLink.trim() && !looksLikeWebAddress(values.fullCostLink)) {
        setLinkError("That isn't a web address. Try one like www.example.com.")
        document.getElementById('reply-tracking-link')?.focus()
        return
      }
    }
    const roughCost = values.estimatedCost.trim() === '' ? 0 : parseFloat(values.estimatedCost)
    try {
      // Re-opening with "start fresh": wipe the old round first, so a failed
      // reset aborts before the trip is switched back on.
      if (isReopening && values.confirmationEnabled && reopenMode === 'fresh') {
        await resetConfirmations.mutateAsync({})
      }
      // Turning tracking OFF only switches it off: the message, link, capacity and reply-by date stay on the trip, so turning it back on finds them (BUG-PEOPLE-08;
      // clearing them used to strand anyone on the waitlist with no capacity). They are written only while tracking is on (confirmationSettingsPatch).
      // The reply-by is a calendar date: stored as the END of that day on the trip's clock (docs/TIME.md rule 5), and only when the person changed it.
      if (!values.confirmationEnabled && trip?.confirmation_enabled && waitlistedCount > 0 && moveWaitlistChoice) {
        await moveWaitlist.mutateAsync()
      }
      await updateTrip.mutateAsync(
        confirmationSettingsPatch({
          confirmationEnabled: values.confirmationEnabled,
          confirmationMessage: values.confirmationMessage,
          fullCostLink: values.fullCostLink,
          capacityLimit: values.capacityLimit,
          confirmationDeadlineIso:
            values.confirmationDeadline === seedForDirtyCheck.confirmationDeadline
              ? undefined
              : values.confirmationDeadline
                ? replyByInstant(values.confirmationDeadline, tz)
                : null,
          roughCost,
          currency: values.currency,
        })
      )
      showToast({ type: 'success', message: 'Reply tracking saved' })
      clearDraft()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save settings", description: (err as Error).message })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title="Reply tracking">
      <SheetForm
        onSubmit={() => guard.run(handleSave)}
        submitLabel="Save settings"
        pending={updateTrip.isPending || resetConfirmations.isPending || moveWaitlist.isPending}
        missing={missing}
      >
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-meta font-semibold text-[var(--text-primary)]">Enable confirmation tracking</h3>
            <p className="text-body text-[var(--text-secondary)]">
              Turn this on when you need firm commitments before booking. People answer "Are you coming?". "I'm in" means they share the costs you book.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={values.confirmationEnabled}
            aria-label="Enable confirmation tracking"
            onClick={() => updateField('confirmationEnabled', !values.confirmationEnabled)}
            className="inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]"
          >
            <span
              className={`relative inline-flex h-8 w-14 rounded-full border-2 transition-colors ${
                values.confirmationEnabled ? 'border-[var(--action)] bg-[var(--action)]' : 'border-[var(--border-control)] bg-[var(--surface-sunken)]'
              }`}
            >
              <span
                className={`pointer-events-none absolute left-1 top-1 h-5 w-5 rounded-full transition-transform duration-200 ${
                  values.confirmationEnabled ? 'translate-x-6 bg-[var(--on-action)]' : 'translate-x-0 bg-[var(--border-control)]'
                }`}
              />
            </span>
          </button>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
            <Input
              id="reply-tracking-cost"
              label={ROUGH_COST_LABEL}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={values.estimatedCost}
              onChange={(e) => updateField('estimatedCost', e.target.value)}
              placeholder="e.g. 500"
            />
            <Select
              label="Currency"
              value={values.currency}
              onChange={(e) => updateField('currency', e.target.value)}
              options={CURRENCY_OPTIONS}
            />
          </div>
          <p className="text-meta text-[var(--text-muted)]">{ROUGH_COST_HELP}</p>
        </div>

        {!values.confirmationEnabled && trip?.confirmation_enabled && waitlistQuestion && (
          <label className="flex cursor-pointer items-start gap-3 text-body text-[var(--text-primary)]">
            <input type="checkbox" className="h-6 w-6 shrink-0 accent-[var(--action)]" checked={moveWaitlistChoice} onChange={(e) => setMoveWaitlistChoice(e.target.checked)} />
            <span>{waitlistQuestion} Places are not counted while reply tracking is off, so they would otherwise stay queued with no way to be offered a place.</span>
          </label>
        )}

        {isReopening && values.confirmationEnabled && (
          <fieldset className="space-y-2">
            <legend className="text-meta font-semibold text-[var(--text-primary)]">
              {describeResetCount(existingCount)} from the previous round
            </legend>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body text-[var(--text-primary)]">
              <input type="radio" name="reopen-mode" className="h-6 w-6 shrink-0 accent-[var(--action)]" checked={reopenMode === 'keep'} onChange={() => setReopenMode('keep')} />
              <span>Keep them (people stay Going)</span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-body text-[var(--text-primary)]">
              <input type="radio" name="reopen-mode" className="h-6 w-6 shrink-0 accent-[var(--action)]" checked={reopenMode === 'fresh'} onChange={() => setReopenMode('fresh')} />
              <span>Start fresh (everyone goes back to No reply yet; the reset sends no email, but normal reminders resume)</span>
            </label>
          </fieldset>
        )}

        {values.confirmationEnabled && (
          <div className="space-y-4">
            <div>
              <TextArea
                label="Confirmation message (optional, markdown)"
                value={values.confirmationMessage}
                onChange={(e) => updateField('confirmationMessage', e.target.value)}
                rows={5}
                maxLength={1000}
                showCount
                helperText={'Shown on the trip brief and when someone says "I\'m in". Explain what you\'ll book and what it costs.'}
              />
              <Button variant="quiet" size="sm" onClick={() => updateField('showPreview', !values.showPreview)}>
                {values.showPreview ? 'Hide preview' : 'Show preview'}
              </Button>
              {values.showPreview && (
                <div className="space-y-2 break-words rounded-card bg-[var(--surface-sunken)] p-4 text-body">
                  <ReactMarkdown remarkPlugins={[remarkBreaks]}>{values.confirmationMessage || '*Nothing to preview yet*'}</ReactMarkdown>
                </div>
              )}
            </div>

            <Input
              label="Link to more details (optional), e.g. the booking page"
              helperText="Opens outside the app, labelled with its website address."
              id="reply-tracking-link"
              // Not type="url": the browser's check refuses a stored "www.villa.com" and blocks the whole save. looksLikeWebAddress is the check.
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              value={values.fullCostLink}
              error={linkError || undefined}
              onChange={(e) => {
                setLinkError('')
                updateField('fullCostLink', e.target.value)
              }}
              placeholder="https://..."
            />

            <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <Input
                id="reply-tracking-capacity"
                label="Capacity limit (optional)"
                type="number"
                value={values.capacityLimit}
                onChange={(e) => updateField('capacityLimit', e.target.value)}
                placeholder="Unlimited"
              />
              <Input
                label="Reply-by deadline (optional)"
                type="date"
                value={values.confirmationDeadline}
                onChange={(e) => updateField('confirmationDeadline', e.target.value)}
              />
            </div>
          </div>
        )}

        {trip?.confirmation_enabled && existingCount > 0 && (
          <div className="space-y-2">
            <p className="text-body text-[var(--text-secondary)]">
              Booking fell through? Reset {describeResetCount(existingCount)} and start a new round.
            </p>
            <Button variant="danger-outline" fullWidth onClick={() => setResetOpen(true)}>
              Reset replies
            </Button>
          </div>
        )}
      </SheetForm>

      <ResetConfirmationsSheet isOpen={resetOpen} onClose={() => setResetOpen(false)} tripId={tripId} />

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
