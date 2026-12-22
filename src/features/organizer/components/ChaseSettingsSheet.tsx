import { useEffect } from 'react'
import { Modal, Input, Select, SheetForm, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useUpdateTrip } from '../../../lib/queries/useTrip'
import { useTripActivityLog } from '../lib/activity'
import { parseChaseSettings, type ChaseSettings } from '../lib/chaseSettings'
import { parseAiAutonomy, type AiAutonomy } from '../lib/aiAutonomy'
import type { Trip } from '../../../types'
import type { Json } from '../../../types/database.types'

interface ChaseFormValues {
  enabled: boolean
  paused: boolean
  actionReminders: boolean
  autoDecide: boolean
  delayHours: string
  quietEnabled: boolean
  quietStart: string
  quietEnd: string
  maxReminders: string
  aiAutonomy: AiAutonomy
}

function fromSettings(s: ChaseSettings, aiAutonomy: AiAutonomy): ChaseFormValues {
  return {
    enabled: s.enabled,
    paused: s.paused,
    actionReminders: s.action_reminders,
    autoDecide: s.auto_decide,
    delayHours: String(s.delay_hours),
    quietEnabled: s.quiet_hours != null,
    quietStart: String(s.quiet_hours?.start ?? 22),
    quietEnd: String(s.quiet_hours?.end ?? 8),
    maxReminders: String(s.max_reminders),
    aiAutonomy,
  }
}

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, '0')}:00` }))

export interface ChaseSettingsSheetProps {
  isOpen: boolean
  onClose: () => void
  trip: Trip
}

/**
 * Per-trip auto-chase settings (plan §14) — writes trips.chase_settings
 * jsonb {enabled, action_reminders, delay_hours, quiet_hours,
 * max_reminders}. Two independent toggles live here: `enabled` (the
 * bundled chase kinds — unclaimed items, unvoted polls, RSVPs, waitlist,
 * settlements) is opt-IN and defaults to off; `action_reminders` (the
 * action-deadline email ladder) is opt-OUT and defaults to on, because
 * giving a to-do a deadline is itself the opt-in for its reminders.
 */
export function ChaseSettingsSheet({ isOpen, onClose, trip }: ChaseSettingsSheetProps) {
  const { showToast } = useToast()
  const updateTrip = useUpdateTrip(trip.id)
  const logActivity = useTripActivityLog(trip.id)

  const seed = fromSettings(parseChaseSettings(trip.chase_settings), parseAiAutonomy(trip.chase_settings))
  // This sheet only ever edits the trip's existing chase settings (no
  // create mode) -- draft persistence is disabled so a stale autosave from
  // a previous open can never override the live trip record (Form & Flow
  // Standard §5.2).
  const { values, setValues, updateField, clearDraft } = useFormDraft<ChaseFormValues>(
    `chase-settings:${trip.id}`,
    seed,
    { enabled: false }
  )

  useEffect(() => {
    if (isOpen) setValues(fromSettings(parseChaseSettings(trip.chase_settings), parseAiAutonomy(trip.chase_settings)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, trip.id])

  const isDirty = JSON.stringify(values) !== JSON.stringify(seed)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const wholeNumber = (text: string) => /^\s*\d+\s*$/.test(text)
  // A part hour is cut off on saving, as it always was; only nothing, words or a negative number is refused.
  const missing = !(values.delayHours.trim() !== '' && Number(values.delayHours) >= 0)
    ? { text: 'Wait: a number of hours, 0 or more.', field: 'chase-delay' }
    : !wholeNumber(values.maxReminders) || Number(values.maxReminders) < 1
      ? { text: 'Reminders: a whole number, 1 or more.', field: 'chase-max' }
      : // Only for a number typed now: a larger one already stored must not stop the other settings being saved.
        Number(values.maxReminders) > 10 && values.maxReminders !== seed.maxReminders
        ? { text: 'Use 10 reminders or fewer.', field: 'chase-max' }
        : null

  const handleSave = async () => {
    if (missing) return
    const delay = parseInt(values.delayHours, 10)
    const maxReminders = parseInt(values.maxReminders, 10)
    const settings: ChaseSettings = {
      enabled: values.enabled,
      paused: values.paused,
      action_reminders: values.actionReminders,
      auto_decide: values.autoDecide,
      delay_hours: delay,
      quiet_hours: values.quietEnabled
        ? { start: parseInt(values.quietStart, 10), end: parseInt(values.quietEnd, 10) }
        : null,
      max_reminders: maxReminders,
    }
    try {
      // Merge over the raw jsonb rather than replacing it: chase_settings
      // also carries keys owned by other flows (e.g. the creation wizard's
      // dates_pending/dates_section_id) which must survive a save here.
      const existing =
        trip.chase_settings && typeof trip.chase_settings === 'object' && !Array.isArray(trip.chase_settings)
          ? (trip.chase_settings as Record<string, Json>)
          : {}
      await updateTrip.mutateAsync({
        chase_settings: {
          ...existing,
          ...(settings as unknown as Record<string, Json>),
          ai_autonomy: values.aiAutonomy,
        } as Json,
      })
      logActivity({ verb: 'chase_settings_updated', metadata: { enabled: settings.enabled, paused: settings.paused, ai_autonomy: values.aiAutonomy } })
      showToast({
        type: 'success',
        message: settings.paused ? 'Reminders paused' : settings.enabled ? 'Reminders are on' : 'Reminder settings saved',
        description: settings.enabled && !settings.paused ? 'Each person gets one email a day, at about 8 am on their own clock.' : undefined,
      })
      clearDraft()
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't save settings", description: (err as Error).message })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="md" title="Reminder settings">
      <SheetForm onSubmit={handleSave} submitLabel="Save settings" pending={updateTrip.isPending} missing={missing} autoFocusSingleField={false}>
        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={values.paused}
            onChange={(e) => updateField('paused', e.target.checked)}
            className="h-6 w-6 shrink-0 accent-[var(--action)]"
          />
          <span>
            <span className="block text-body font-medium text-[var(--text-primary)]">Pause every reminder email for this trip</span>
            <span className="block text-meta text-[var(--text-muted)]">
              Stops the daily email, the to-do deadline reminders and the receipt deadline reminders, whatever the settings below say.
              Still sent: receipts you send to the table, payment emails, the result of a receipt, and an offer of a place from the waitlist,
              because each of those answers something a person just did.
            </span>
          </span>
        </label>

        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={values.enabled}
            onChange={(e) => updateField('enabled', e.target.checked)}
            className="h-6 w-6 shrink-0 accent-[var(--action)]"
          />
          <span>
            <span className="block text-body font-medium text-[var(--text-primary)]">Remind people by email</span>
            <span className="block text-meta text-[var(--text-muted)]">
              Each person gets at most one email a day, at about 8 am on their own clock, with a link to exactly what they still owe:
              unanswered questions, leftover receipt items, &quot;Are you coming?&quot;, unpaid payments and trip countdown reminders.
              On for new trips. People can switch these emails off themselves in their profile or from the link in the email.
              To-do deadline reminders are separate, see below.
            </span>
          </span>
        </label>

        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={values.actionReminders}
            onChange={(e) => updateField('actionReminders', e.target.checked)}
            className="h-6 w-6 shrink-0 accent-[var(--action)]"
          />
          <span>
            <span className="block text-body font-medium text-[var(--text-primary)]">To-do deadline reminders</span>
            <span className="block text-meta text-[var(--text-muted)]">
              Any to-do with a deadline emails whoever it is assigned to (or the whole group) 7 days before, 1 day before, and once
              it is overdue. These go out even if &quot;Remind people by email&quot; is off, because giving a to-do a deadline is itself the
              request for a reminder. Turn this off to silence them.
            </span>
          </span>
        </label>

        <label className="flex min-h-11 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={values.autoDecide}
            onChange={(e) => updateField('autoDecide', e.target.checked)}
            className="h-6 w-6 shrink-0 accent-[var(--action)]"
          />
          <span>
            <span className="block text-body font-medium text-[var(--text-primary)]">Decide questions automatically at their deadline</span>
            <span className="block text-meta text-[var(--text-muted)]">
              When a question's answer-by time passes and enough people have answered and one option is clearly
              ahead, it is decided for you and the group is emailed the result. This only happens while reminders
              above are on, so every automatic decision is announced. A tie, or too few answers, is left for you to
              decide. You can reopen any automatic decision. Turn this off to decide every question yourself.
            </span>
          </span>
        </label>

        <div className="grid grid-cols-2 items-end gap-3">
          <Input
            id="chase-delay"
            label="Wait before the first reminder (hours)"
            // Not type="number": the browser's own checks would block a save. `missing` checks what is typed.
            inputMode="numeric"
            value={values.delayHours}
            onChange={(e) => updateField('delayHours', e.target.value)}
            helperText="How long an item stays open before chasing"
          />
          <Input
            id="chase-max"
            label="Max reminders per item"
            inputMode="numeric"
            value={values.maxReminders}
            onChange={(e) => updateField('maxReminders', e.target.value)}
            helperText="Then it escalates to this board"
          />
        </div>

        <div className="space-y-2">
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={values.quietEnabled}
              onChange={(e) => updateField('quietEnabled', e.target.checked)}
              className="h-6 w-6 shrink-0 accent-[var(--action)]"
            />
            <span className="text-body font-medium text-[var(--text-primary)]">Quiet hours (no reminder emails)</span>
          </label>
          {values.quietEnabled && (
            <p className="pl-8 text-meta text-[var(--text-muted)]">
              These hours are on your friends&apos; local time: someone in Hong Kong is not emailed at 3 am just because it is
              evening in London.
            </p>
          )}
          {values.quietEnabled && (
            <div className="grid grid-cols-2 gap-3 pl-8">
              <Select
                label="From"
                value={values.quietStart}
                onChange={(e) => updateField('quietStart', e.target.value)}
                options={HOUR_OPTIONS}
              />
              <Select
                label="Until"
                value={values.quietEnd}
                onChange={(e) => updateField('quietEnd', e.target.value)}
                options={HOUR_OPTIONS}
              />
            </div>
          )}
        </div>

        <p className="rounded-control bg-[var(--surface-sunken)] px-3 py-2 text-meta text-[var(--text-muted)]">
          Emails only go out once email is set up on the server. People who turned reminder emails off are never emailed. You can see
          what was sent, and what was not, in the Emails tab.
        </p>

        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
          <span className="block text-body font-medium text-[var(--text-primary)]">What the assistant may do on its own</span>
          <div className="space-y-2">
            <label className="flex min-h-11 cursor-pointer items-start gap-3">
              <input
                type="radio"
                name="ai-autonomy"
                checked={values.aiAutonomy === 'suggest'}
                onChange={() => updateField('aiAutonomy', 'suggest')}
                className="h-6 w-6 shrink-0 accent-[var(--action)]"
              />
              <span>
                <span className="block text-body font-medium text-[var(--text-primary)]">Always ask first (default)</span>
                <span className="block text-meta text-[var(--text-muted)]">
                  Every suggested change — from paste/photo, chat, or a shared link — waits for someone to review and approve it.
                </span>
              </span>
            </label>
            <label className="flex min-h-11 cursor-pointer items-start gap-3">
              <input
                type="radio"
                name="ai-autonomy"
                checked={values.aiAutonomy === 'auto_own_uploads'}
                onChange={() => updateField('aiAutonomy', 'auto_own_uploads')}
                className="h-6 w-6 shrink-0 accent-[var(--action)]"
              />
              <span>
                <span className="block text-body font-medium text-[var(--text-primary)]">Auto-add my own uploads</span>
                <span className="block text-meta text-[var(--text-muted)]">
                  When YOU paste/photograph something and it parses cleanly with high confidence, it's added
                  immediately — with an "Undo" for a few seconds after. Anything ambiguous, or shared by someone
                  else, still waits for review. Edits and deletes never happen automatically, for anyone.
                </span>
              </span>
            </label>
          </div>
        </div>

      </SheetForm>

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
