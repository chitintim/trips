import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Modal, OptionCard, SheetForm, TextArea, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { queryKeys } from '../../../lib/queries/queryKeys'
import type { ReplyForSomeone, UseSetReplyForResult } from '../../../lib/queries/useSetReplyFor'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import { useSubmitGuard } from '../../../lib/submitGuard'
import { firstNameOf, personName } from '../lib/personName'
import { rememberFocus } from '../lib/keepFocus'
import { answeredThemselves, ONLY_THEY } from '../lib/ownAnswer'
import { rsvpStatusLabel } from '../lib/rsvpLabels'
import { NOTE_IS_SHARED } from '../lib/rsvpTerms'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

const CHOICES: ReadonlyArray<{ value: ReplyForSomeone; label: string }> = [
  { value: 'confirmed', label: 'Going' },
  { value: 'interested', label: 'Not sure' },
  { value: 'declined', label: 'Not going' },
]

interface ReplyForSheetProps {
  tripId: string
  /** The newest copy of their row. */
  person: ParticipantWithUser
  /** Put on the trip by somebody and not joined: writing their reply down does not change that. */
  notJoined?: boolean
  setReply: UseSetReplyForResult['setReply']
  onClose: () => void
}

/** "Priya told me yes at dinner": an organiser writes it down for her. */
/** What the database refuses for a reason that trying again will not change (set_reply_for). */
const REFUSALS = new Set(['they_said_no', 'they_said_yes', 'they_answered', 'trip_over', 'replies_off', 'archived'])

export function ReplyForSheet({ tripId, person, notJoined = false, setReply, onClose }: ReplyForSheetProps) {
  const name = firstNameOf(person.user) || personName(person.user)
  const signature = JSON.stringify([person.confirmation_status, person.confirmation_note])
  const [seen, setSeen] = useState(signature)
  const [choice, setChoice] = useState<ReplyForSomeone | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [changed, setChanged] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const guard = useSubmitGuard()
  const { showToast } = useToast()
  const queryClient = useQueryClient()
  const { confirmClose, guardProps } = useUnsavedChangesGuard(!!choice || !!note)

  // They replied themselves (or another organiser did it) while this was open: say so, and have the choice made again.
  if (signature !== seen && !saving) {
    setSeen(signature)
    setChoice(null)
    setChanged(true)
  }

  const save = async () => {
    if (!choice) return
    const back = rememberFocus()
    setSaving(true)
    try {
      // Read again first: they may have answered for themselves since this list was read, and that must be seen, not written over.
      if (navigator.onLine) {
        await queryClient.refetchQueries({ queryKey: queryKeys.participants(tripId) })
        const fresh = queryClient.getQueryData<ParticipantWithUser[]>(queryKeys.participants(tripId))?.find((p) => p.user_id === person.user_id)
        if (fresh && JSON.stringify([fresh.confirmation_status, fresh.confirmation_note]) !== signature) {
          setSaving(false)
          back()
          return
        }
      }
      const stored = await setReply(person.user_id, choice, note.trim() || undefined)
      await queryClient.invalidateQueries({ queryKey: queryKeys.participants(tripId) })
      showToast(
        stored === 'waitlist'
          ? { type: 'info', message: `The trip is full, so ${name} is on the waitlist.` }
          : { type: 'success', message: `Saved: ${name} is down as ${rsvpStatusLabel(stored)}` }
      )
      onClose()
    } catch (err) {
      setSaving(false)
      const hint = (err as Error & { hint?: string }).hint ?? ''
      if (err instanceof Error && REFUSALS.has(hint)) {
        setRefusal(hint === 'they_answered' ? `They have answered for themselves, ${ONLY_THEY}` : hint === 'they_said_no' ? `${name} answered "Not going", ${ONLY_THEY}` : err.message.replace(/\.?$/, '.')) // raw-error-ok: the database's refusals, by hint
        setChoice(null)
        // the choice has to be made again, so the focus goes to it (the busy button keeps the focus, so nothing else would move it)
        document.getElementById('reply-for')?.focus()
        return
      }
      back()
      showToast({ type: 'error', message: "Couldn't save their reply", description: friendlyMessage(err) })
    }
  }

  return (
    <Modal isOpen onClose={() => confirmClose(onClose)} title={`Reply for ${name}`} size="md">
      <SheetForm onSubmit={() => guard.run(save)} autoFocusSingleField={false} submitLabel="Save reply" pending={saving} blocked={answeredThemselves(person) ? { text: `They answered for themselves, ${ONLY_THEY}` } : null} missing={choice ? null : { text: 'Choose a reply.', field: 'reply-for' }}>
        {refusal && (
          <Banner tone="warn" role="alert">
            {refusal}
          </Banner>
        )}
        {/* Always here, so that the warning is read out when it arrives. */}
        <div role="status" className="empty:hidden">
          {changed && !refusal && (
            <Banner tone="warn">
              {name}&apos;s reply changed while you had this open. It now says {rsvpStatusLabel(person.confirmation_status)}.{' '}
              {answeredThemselves(person) ? `They answered for themselves, ${ONLY_THEY}` : 'Choose again if you still want to change it.'}
            </Banner>
          )}
        </div>
        <div id="reply-for" tabIndex={-1} role="radiogroup" aria-label="Their reply" className="space-y-2">
          {CHOICES.map((c) => (
            <OptionCard key={c.value} kind="one" selected={choice === c.value} onClick={() => {
              setChoice(c.value)
              setRefusal(null)
            }} title={c.label} />
          ))}
        </div>
        <TextArea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} helperText={NOTE_IS_SHARED} rows={2} maxLength={500} />
        <p className="text-body text-[var(--text-secondary)]">They&apos;ll see that you put this in, and can change it.</p>
        {notJoined && <p className="text-body text-[var(--text-primary)]">This doesn&apos;t count as joining. Send them the trip link as well.</p>}
      </SheetForm>
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
