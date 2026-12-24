import { useNavigate } from 'react-router-dom'
import { Modal, SheetForm, TextArea, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useCreateNote } from '../../../lib/queries/useNotes'
import { useTrip } from '../../../lib/queries/useTrip'
import { tripLink } from '../../../lib/share/tripLinks'
import { holdsSecret, looksLikeCode } from '../../../lib/share/secrets'
import { useTripSecrets } from '../../../lib/queries/useTripSecrets'
import { NOTE_CONTENT_MAX_LENGTH } from '../lib/noteSorting'
import { setGroupMessage } from '../lib/tellGroup'
import type { NoteType } from '../../../types'
import { buildNoteInput } from '../lib/noteInput'

interface NoteFormValues {
  content: string
  pinned: boolean
}

export interface NoteComposerProps {
  tripId: string
  /** Opens as a sheet; caller controls whether the composer is shown (e.g. behind a "Post a note" button). */
  onPosted?: () => void
  onCancel?: () => void
  /** 'announcement' opens with "Keep at the top" ticked. */
  defaultType?: NoteType
}

/** The note composer: one message and whether to keep it at the top. A pinned note is saved as an `announcement`, any other as a `note`. */
export function NoteComposer({ tripId, onPosted, onCancel, defaultType = 'note' }: NoteComposerProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const createNote = useCreateNote(tripId)
  const { data: trip } = useTrip(tripId)
  const { canManageTrip } = useTripPermissions(trip)

  const pinnedByDefault = defaultType === 'announcement'
  const draftKey = `note-composer:${tripId}`
  const emptyValues: NoteFormValues = { content: '', pinned: pinnedByDefault }
  const { values, updateField, clearDraft } = useFormDraft<NoteFormValues>(draftKey, emptyValues)
  // A draft kept from before "Keep at the top" has no answer to it.
  const pinned = values.pinned ?? pinnedByDefault

  const isDirty = values.content.trim().length > 0 || pinned !== pinnedByDefault
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isDirty)

  // A note is read by everyone on the trip: say so when it looks as if it holds a code. A warning only, never a stop.
  const secrets = useTripSecrets(tripId)
  const saved = holdsSecret(values.content, secrets)
  const warn = saved || looksLikeCode(values.content)

  const trimmedLength = values.content.trim().length
  const canPost = trimmedLength > 0 && trimmedLength <= NOTE_CONTENT_MAX_LENGTH
  const missing = canPost
    ? null
    : { text: trimmedLength === 0 ? 'Write a message first.' : `Keep it to ${NOTE_CONTENT_MAX_LENGTH} characters.`, field: 'note-message' }

  // While a post is in flight it cannot be called back, so nothing closes the sheet: "Discard" would still post it.
  const handleCancel = () => {
    if (!createNote.isPending) confirmClose(() => onCancel?.())
  }

  const handleSubmit = async () => {
    if (!user || !canPost) return
    try {
      const content = values.content.trim()
      await createNote.mutateAsync(buildNoteInput(user.id, { noteType: (pinned ? 'announcement' : 'note') as NoteType, content }))
      clearDraft()
      const tell = () => {
        // A message leaves the trip: a note with a saved code or reference is pointed to, not copied.
        setGroupMessage({ tripId, message: saved ? `I've put a new note on ${trip?.name ?? 'the trip'}. It's in the app:\n${tripLink(tripId)}` : `${content}\n\n${tripLink(tripId)}` })
        // Today draws the sheet.
        if (window.location.pathname.replace(/\/$/, '').split('/').pop() !== tripId) navigate(`/${tripId}`)
      }
      showToast({ type: 'success', message: 'Note posted', ...(canManageTrip ? { action: { label: 'Tell the group', onClick: tell }, duration: 10_000 } : {}) })
      onPosted?.()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't post note", description: (err as Error).message })
    }
  }

  // A sheet, not an inline card: its buttons stay pinned above the phone's bottom bar and keyboard.
  return (
    <>
      <Modal isOpen onClose={handleCancel} closeDisabled={createNote.isPending} title="New note">
        <SheetForm onSubmit={handleSubmit} submitLabel="Post" pending={createNote.isPending} missing={missing} onCancel={handleCancel}>
          <TextArea
            id="note-message"
            label="Message"
            value={values.content}
            onChange={(e) => updateField('content', e.target.value)}
            placeholder="Type your message... (markdown supported)"
            rows={3}
            maxLength={NOTE_CONTENT_MAX_LENGTH}
            showCount
            autoFocus
            aria-describedby={warn ? 'note-warning' : undefined}
          />
          {/* Always here, so that it is read out when it appears; the field names it while it shows. */}
          <p id="note-warning" role="status" className={warn ? 'text-meta text-[var(--text-warn)]' : 'sr-only'}>
            {warn ? `This looks like a code or a password. Everyone on the trip can read a note, whether or not they're coming.${canManageTrip ? ' Codes are safer under Good to have.' : ''}` : ''}
          </p>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" checked={pinned} onChange={(e) => updateField('pinned', e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--action)]" />
            <span className="text-body text-[var(--text-primary)]">Keep at the top</span>
          </label>
        </SheetForm>
      </Modal>

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />
    </>
  )
}
