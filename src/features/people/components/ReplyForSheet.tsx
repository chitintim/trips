import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Banner, Modal, OptionCard, SheetForm, TextArea, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { queryKeys } from '../../../lib/queries/queryKeys'
import type { ReplyForSomeone, UseSetReplyForResult } from '../../../lib/queries/useSetReplyFor'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { useUnsavedChangesGuard } from '../../../lib/forms/useUnsavedChangesGuard'
import { useSubmitGuard } from '../../../lib/submitGuard'
import { firstNameOf, personName } from '../lib/personName'
import { rsvpStatusLabel } from '../lib/rsvpLabels'
import { NOTE_IS_SHARED } from '../lib/rsvpTerms'

const CHOICES: ReadonlyArray<{ value: ReplyForSomeone; label: string }> = [
  { value: 'confirmed', label: 'Going' },
  { value: 'interested', label: 'Not sure' },
  { value: 'declined', label: 'Not going' },
]

interface ReplyForSheetProps {
  tripId: string
  /** The newest copy of their row. */
  person: ParticipantWithUser
  setReply: UseSetReplyForResult['setReply']
  onClose: () => void
}

/** "Priya told me yes at dinner": an organiser writes it down for her. */
export function ReplyForSheet({ tripId, person, setReply, onClose }: ReplyForSheetProps) {
  const name = firstNameOf(person.user) || personName(person.user)
  const signature = JSON.stringify([person.confirmation_status, person.confirmation_note])
  const [seen, setSeen] = useState(signature)
  const [choice, setChoice] = useState<ReplyForSomeone | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [changed, setChanged] = useState(false)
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
    setSaving(true)
    try {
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
      showToast({ type: 'error', message: "Couldn't save their reply", description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Modal isOpen onClose={() => confirmClose(onClose)} title={`Reply for ${name}`} size="md">
      <SheetForm onSubmit={() => guard.run(save)} submitLabel="Save reply" pending={saving} missing={choice ? null : { text: 'Choose a reply.', field: 'reply-for' }}>
        {changed && (
          <Banner tone="warn" role="status">
            {name}&apos;s reply changed while you had this open. It now says {rsvpStatusLabel(person.confirmation_status)}. Choose again if you still want to change it.
          </Banner>
        )}
        <div id="reply-for" tabIndex={-1} role="radiogroup" aria-label="Their reply" className="space-y-2">
          {CHOICES.map((c) => (
            <OptionCard key={c.value} kind="one" selected={choice === c.value} onClick={() => setChoice(c.value)} title={c.label} />
          ))}
        </div>
        <TextArea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} helperText={NOTE_IS_SHARED} rows={2} maxLength={500} />
        <p className="text-body text-[var(--text-secondary)]">They&apos;ll see that you put this in, and can change it.</p>
      </SheetForm>
      <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
    </Modal>
  )
}
