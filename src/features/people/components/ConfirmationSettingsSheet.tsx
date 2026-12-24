import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import { Modal, Banner, Button, Disclosure, Input, TextArea, Select, SheetForm, useToast, LABEL_CLASS } from '../../../components/ui'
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
import { useAuth } from '../../../hooks/useAuth'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { holdsSecret, looksLikeCode } from '../../../lib/share/secrets'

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
  const { user } = useAuth()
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
  const [moreOpen, setMoreOpen] = useState(false)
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

  const formOfTrip: SettingsFormValues | null = trip
    ? {
        confirmationEnabled: trip.confirmation_enabled || false,
        confirmationMessage: trip.confirmation_message || '',
        estimatedCost: trip.estimated_accommodation_cost?.toString() || '',
        currency: trip.accommodation_cost_currency || 'GBP',
        fullCostLink: trip.full_cost_link || '',
        capacityLimit: trip.capacity_limit?.toString() || '',
        confirmationDeadline: replyByDate(trip.confirmation_deadline, tz) ?? '',
        showPreview: false,
      }
    : null
  const stored = JSON.stringify(formOfTrip)

  // "Show this on the invitation too". Drawn only where the trip row has the column. `tick` is what was pressed here; until then the box follows the
  // stored value, except for a message written into an empty box, which starts ticked.
  const row = trip as unknown as { message_on_invite?: boolean; message_on_invite_by?: string | null } | undefined
  const canShow = !!row && 'message_on_invite' in row
  const storedTick = row?.message_on_invite === true
  const [tick, setTick] = useState<boolean | null>(null)
  const openedEmpty = useRef(false)
  const [tickCleared, setTickCleared] = useState(false)
  // The database clears the tick when anybody but the person who ticked changes the words, so the box does the same before the save.
  const theirTick = storedTick && !!row?.message_on_invite_by && row.message_on_invite_by !== user?.id
  const myNewWords = !!formOfTrip && values.confirmationMessage.trim() !== formOfTrip.confirmationMessage.trim()
  const hasMessage = values.confirmationMessage.trim() !== ''
  const shownTick = hasMessage && (tick ?? (theirTick && myNewWords ? false : openedEmpty.current || storedTick))
  const secrets = useTripSecrets(isOpen && canShow ? tripId : undefined)
  const holdsCode = shownTick && (holdsSecret(values.confirmationMessage, secrets) || looksLikeCode(values.confirmationMessage))

  // What the form was filled from. When somebody else changes the settings while it is open, what has not been touched follows theirs, and the
  // person is told: saving writes every field, so a stale one would put their change back.
  const openedFrom = useRef<SettingsFormValues | null>(null)
  const saving = useRef(false)
  const [changedElsewhere, setChangedElsewhere] = useState(false)
  useEffect(() => {
    if (!isOpen) {
      openedFrom.current = null
      return
    }
    if (!formOfTrip || saving.current) return
    const before = openedFrom.current
    openedFrom.current = formOfTrip
    if (!before) {
      setReopenMode('keep')
      setLinkError('')
      setMoreOpen(false)
      setChangedElsewhere(false)
      setTick(null)
      setTickCleared(false)
      openedEmpty.current = !formOfTrip.confirmationMessage.trim()
      setValues(formOfTrip)
      return
    }
    // Somebody else changed the words: what was ticked, or would have been, was not about them.
    if (formOfTrip.confirmationMessage !== before.confirmationMessage) {
      openedEmpty.current = false
      setTick(null)
    }
    setValues((mine) => {
      const next = { ...mine }
      for (const key of Object.keys(formOfTrip) as (keyof SettingsFormValues)[]) {
        if (key !== 'showPreview' && mine[key] === before[key]) Object.assign(next, { [key]: formOfTrip[key] })
      }
      return next
    })
    setChangedElsewhere(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, trip?.id, stored])

  // Ticked, then no longer with other words: the database cleared it because somebody else changed the message.
  const storedMessage = formOfTrip?.confirmationMessage ?? ''
  const last = useRef({ tick: storedTick, message: storedMessage })
  useEffect(() => {
    if (isOpen && !saving.current && last.current.tick && !storedTick && last.current.message !== storedMessage) setTickCleared(true)
    last.current = { tick: storedTick, message: storedMessage }
  }, [isOpen, storedTick, storedMessage])

  const seedForDirtyCheck: SettingsFormValues = formOfTrip ? { ...formOfTrip, showPreview: values.showPreview } : EMPTY_VALUES
  const isDirty = JSON.stringify(values) !== JSON.stringify(seedForDirtyCheck) || (tick !== null && tick !== storedTick)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  if (!isOrganizer) return null

  const capacity = values.capacityLimit.trim()
  const missing =
    values.estimatedCost.trim() !== '' && !(Number(values.estimatedCost) >= 0)
      ? { text: 'The rough cost can’t be negative.', field: 'reply-tracking-cost' }
      : values.confirmationEnabled && capacity !== '' && !(Number.isInteger(Number(capacity)) && Number(capacity) > 0)
        ? { text: 'Places: a whole number, 1 or more.', field: 'reply-tracking-capacity' }
        : null
  // Fewer places than people already going is worth a word; fewer than going and waiting is what a waitlist is for.
  const going = (participants ?? []).filter((p) => p.confirmation_status === 'confirmed' && p.active !== false).length
  const tooFew = values.confirmationEnabled && !missing && capacity !== '' && Number(capacity) < going
  // A field inside "More" that stops the save must be on screen.
  const showMore = moreOpen || !!linkError || missing?.field === 'reply-tracking-cost'

  const handleSave = async () => {
    if (missing) return
    if (values.confirmationEnabled) {
      if (values.fullCostLink.trim() && !looksLikeWebAddress(values.fullCostLink)) {
        setLinkError("That isn't a web address. Try one like www.example.com.")
        setMoreOpen(true)
        setTimeout(() => document.getElementById('reply-tracking-link')?.focus())
        return
      }
    }
    const roughCost = values.estimatedCost.trim() === '' ? 0 : parseFloat(values.estimatedCost)
    saving.current = true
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
      // Written only where the box is drawn, and only when it differs from what is stored. Never ticked with no message.
      const sendTick = canShow && values.confirmationEnabled && shownTick !== storedTick
      // Somebody else's tick is cleared by the write that changes their words, so ticking it again as your own takes a second write.
      const tickAgain = canShow && values.confirmationEnabled && shownTick && theirTick && myNewWords
      const patch: Record<string, unknown> = {
        ...confirmationSettingsPatch({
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
        }),
        ...(sendTick ? { message_on_invite: shownTick } : {}),
      }
      await updateTrip.mutateAsync(patch)
      if (tickAgain) await updateTrip.mutateAsync({ message_on_invite: true } as unknown as Parameters<typeof updateTrip.mutateAsync>[0])
      showToast({ type: 'success', message: 'Replies and places saved' })
      clearDraft()
      onClose()
      saving.current = false
    } catch (err) {
      saving.current = false
      showToast({ type: 'error', message: "Couldn't save settings", description: (err as Error).message })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="lg" title="Replies and places">
      <SheetForm
        onSubmit={() => guard.run(handleSave)}
        submitLabel={tooFew ? 'Save anyway' : 'Save settings'}
        pending={updateTrip.isPending || resetConfirmations.isPending || moveWaitlist.isPending}
        missing={missing}
      >
        {changedElsewhere && (
          <Banner tone="warn" role="status">
            Somebody else changed these settings while you had this open. What you haven't touched now shows theirs.
          </Banner>
        )}

        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className={LABEL_CLASS}>Ask people if they're coming</h3>
            <p className="text-body text-[var(--text-secondary)]">
              People reply to "Are you coming?". "I'm in" means they share the costs you book.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={values.confirmationEnabled}
            aria-label="Ask people if they're coming"
            onClick={() => updateField('confirmationEnabled', !values.confirmationEnabled)}
            className="inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--action)]"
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

        {!values.confirmationEnabled && trip?.confirmation_enabled && waitlistQuestion && (
          <label className="flex cursor-pointer items-start gap-3 text-body text-[var(--text-primary)]">
            <input type="checkbox" className="h-6 w-6 shrink-0 accent-[var(--action)]" checked={moveWaitlistChoice} onChange={(e) => setMoveWaitlistChoice(e.target.checked)} />
            <span>{waitlistQuestion} Places are not counted while people aren’t asked if they’re coming, so they would otherwise stay queued with no way to be offered a place.</span>
          </label>
        )}

        {isReopening && values.confirmationEnabled && (
          <fieldset className="space-y-2">
            <legend className={LABEL_CLASS}>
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
          <div className="space-y-2">
            <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 [&>*]:min-w-0">
              <Input
                id="reply-tracking-capacity"
                label="Places (optional)"
                type="number"
                value={values.capacityLimit}
                onChange={(e) => updateField('capacityLimit', e.target.value)}
                placeholder="Unlimited"
              />
              <Input
                label="Reply by (optional)"
                type="date"
                value={values.confirmationDeadline}
                onChange={(e) => updateField('confirmationDeadline', e.target.value)}
              />
            </div>
            {tooFew && (
              <Banner tone="warn" role="status">
                {going === 1 ? '1 person is' : `${going} people are`} already going. Nobody is removed, but nobody new can join.
              </Banner>
            )}
          </div>
        )}

        <div className="-mx-[16px]">
          <Disclosure title="More" open={showMore} onOpenChange={setMoreOpen}>
            <div className="space-y-4 px-4 pb-2">
            <div className="space-y-2">
              <div className="grid [&_input]:px-[4px] grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 [&>*]:min-w-0">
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

              {values.confirmationEnabled && (
                <div className="space-y-4">
                <div>
                  <TextArea
                    label="Message to the group (optional)"
                    value={values.confirmationMessage}
                    onChange={(e) => updateField('confirmationMessage', e.target.value)}
                    rows={5}
                    maxLength={1000}
                    showCount
                    helperText={'Shown on the trip brief and when someone says "I\'m in". Explain what you\'ll book and what it costs.'}
                  />
                  {canShow && (
                    <div className="space-y-2 pb-2">
                      {tickCleared && (
                        <Banner tone="warn" role="status">
                          Somebody else changed the message, so it no longer shows on the invitation.
                        </Banner>
                      )}
                      {theirTick && myNewWords && tick === null && (
                        <p role="status" className="text-meta text-[var(--text-warn)]">
                          You've changed the words, so tick the box again if they should show on the invitation.
                        </p>
                      )}
                      <label className="flex min-h-11 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-6 w-6 shrink-0 accent-[var(--action)]"
                          checked={shownTick}
                          aria-describedby="message-on-invite-help"
                          onChange={(e) => {
                            setTick(e.target.checked)
                            setTickCleared(false)
                          }}
                        />
                        <span className="text-body text-[var(--text-primary)]">Show this on the invitation too</span>
                      </label>
                      <p id="message-on-invite-help" className="text-meta text-[var(--text-secondary)]">
                        {shownTick
                          ? 'Anyone with the invite link can read this message, including later changes. Leave out addresses, codes and phone numbers.'
                          : 'Only people on the trip see it.'}
                      </p>
                      {shownTick && values.confirmationMessage.trim().length > 500 && (
                        <p className="text-meta text-[var(--text-secondary)]">The invitation shows the first 500 characters.</p>
                      )}
                      {holdsCode && (
                        <Banner tone="warn" role="status">
                          This looks like a code or a password. Anyone with the invite link can read it.
                        </Banner>
                      )}
                    </div>
                  )}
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
            </div>
          </Disclosure>
        </div>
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
