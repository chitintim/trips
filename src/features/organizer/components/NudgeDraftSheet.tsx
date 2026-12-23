import { useEffect, useRef, useState } from 'react'
import { Modal, SheetForm, TextArea, Spinner, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { requestNudgeDraft, NudgeQuotaError } from '../lib/nudgeClient'
import { useTripActivityLog } from '../lib/activity'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import type { Blocker } from '../lib/blockers'
import { shownTitle } from '../../actions/lib/todoText'

export interface NudgeDraftSheetProps {
  isOpen: boolean
  onClose: () => void
  tripId: string
  targetUserId: string
  targetName: string
  blocker: Blocker
  /** Everything the person still owes, for one message about all of it (P10 writes it); `blocker` is then the first. Until then only `blocker` is used. */
  blockers?: ReadonlyArray<Blocker>
}

/** The server's own plain sentence when it sent one (a person who has already voted, a daily limit...); otherwise a general one. */
function draftFailureReason(err: unknown): string {
  const m = err instanceof Error ? err.message.trim() : ''
  const ours = m.length > 0 && m.length <= 200 && !/HTTP \d{3}|Failed to fetch|NetworkError|Not authenticated|Load failed/i.test(m)
  return ours ? (/[.!?]$/.test(m) ? m : `${m}.`) : 'We couldn’t draft that one.'
}

/**
 * One-tap nudge composer (plan §14): calls the nudge-draft edge function
 * for an AI draft, lets the organizer edit it, then copies it (deep link
 * included) to the clipboard for WhatsApp. If the AI is unavailable or the
 * quota is spent, degrades to a blank editable draft with the trip deep
 * link so the organizer can still nudge by hand.
 */
export function NudgeDraftSheet({ isOpen, onClose, tripId, targetUserId, targetName, blocker }: NudgeDraftSheetProps) {
  const { showToast } = useToast()
  const logActivity = useTripActivityLog(tripId)
  const [message, setMessage] = useState('')
  const [deepLink, setDeepLink] = useState('')
  const [loading, setLoading] = useState(false)
  const [aiNote, setAiNote] = useState<string | null>(null)
  const requestedFor = useRef<string | null>(null)
  // Baseline to diff against for the dirty-close guard: the last
  // auto-populated (AI draft or fallback) message, not '' -- so the guard
  // only fires once the organizer actually edits the draft themselves.
  const baselineMessage = useRef('')

  useEffect(() => {
    if (!isOpen) {
      requestedFor.current = null
      return
    }
    const requestKey = `${targetUserId}:${blocker.kind}:${blocker.entityId ?? ''}`
    if (requestedFor.current === requestKey) return
    requestedFor.current = requestKey

    const fallbackLink = `${window.location.origin}${import.meta.env.BASE_URL ?? '/'}`.replace(/\/$/, '') + `/${tripId}`
    setMessage('')
    baselineMessage.current = ''
    setDeepLink(fallbackLink)
    setAiNote(null)

    if (!blocker.nudgeType) {
      const fallbackMessage = `Hey ${targetName.split(' ')[0]}! ${blocker.detail ?? blocker.label} ${fallbackLink}`
      setMessage(fallbackMessage)
      baselineMessage.current = fallbackMessage
      setAiNote("The assistant can't draft this kind of reminder — edit freely.")
      return
    }

    setLoading(true)
    requestNudgeDraft({
      trip_id: tripId,
      target_user_id: targetUserId,
      blocker_type: blocker.nudgeType,
      blocker_entity_id: blocker.entityId,
    })
      .then((draft) => {
        setMessage(draft.message)
        baselineMessage.current = draft.message
        setDeepLink(draft.deep_link)
      })
      .catch((err) => {
        setAiNote(
          err instanceof NudgeQuotaError
            ? 'Today’s limit for drafted messages is reached. Write it yourself, the link below still works.'
            : `${draftFailureReason(err)} You can write it yourself, the link below still works.`
        )
        const fallbackMessage = `Hey ${targetName.split(' ')[0]}! ${blocker.detail ?? blocker.label} ${fallbackLink}`
        setMessage(fallbackMessage)
        baselineMessage.current = fallbackMessage
      })
      .finally(() => setLoading(false))
  }, [isOpen, tripId, targetUserId, targetName, blocker])

  const isDirty = message !== baselineMessage.current
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const handleCopy = async () => {
    if (!message.trim()) return
    const text = message.includes(deepLink) || !deepLink ? message : `${message.trimEnd()} ${deepLink}`
    try {
      await navigator.clipboard.writeText(text)
      showToast({ type: 'success', message: 'Copied. Paste it into WhatsApp.' })
      logActivity({
        verb: 'nudge_drafted',
        entity: { type: 'user', id: targetUserId, label: targetName },
        metadata: { blocker_kind: blocker.kind, entity_id: blocker.entityId ?? null },
      })
      onClose()
    } catch {
      showToast({ type: 'error', message: "Couldn't copy to clipboard", description: 'Select and copy the text manually.' })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={handleClose} size="md" title={`Remind ${targetName}`}>
      <SheetForm
        onSubmit={handleCopy}
        submitLabel="Copy for WhatsApp"
        submitDisabled={loading}
        missing={loading || message.trim() ? null : { text: 'Write a message.', field: 'nudge-message' }}
        autoFocusSingleField={false}
      >
        <p className="break-words rounded-control bg-[var(--surface-sunken)] px-3 py-2 text-body text-[var(--text-secondary)]">{shownTitle(blocker.detail ?? blocker.label)}</p>

        {loading ? (
          <div className="flex items-center justify-center gap-3 py-6 text-body text-[var(--text-muted)]">
            <Spinner size="sm" /> Drafting a friendly message…
          </div>
        ) : (
          <>
            {aiNote && <p className="text-meta text-[var(--text-muted)]">{aiNote}</p>}
            <TextArea
              id="nudge-message"
              label="Message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={5}
              helperText="Edit freely. The link takes them straight to the to-do."
            />
            {deepLink && <p className="break-all text-meta text-[var(--text-muted)]">Link: {deepLink}</p>}
          </>
        )}
      </SheetForm>

      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
