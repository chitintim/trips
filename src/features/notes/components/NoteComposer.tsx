import { Modal, SheetForm, TextArea, Chip, useToast, ConfirmDiscardSheet } from '../../../components/ui'
import { useFormDraft, useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { useCreateNote } from '../../../lib/queries/useNotes'
import { NOTE_TYPE_CONFIG, NOTE_CONTENT_MAX_LENGTH } from '../lib/noteSorting'
import type { NoteType } from '../../../types'

/** The sheet's title for the chosen type. Inside a trip these are all notes; "announcement" is only the site-wide one (docs/GLOSSARY.md). */
const SHEET_TITLE: Record<NoteType, string> = {
  announcement: 'New note',
  note: 'New note',
  reminder: 'New reminder',
  question: 'New discussion',
  info: 'New note',
}

interface NoteFormValues {
  noteType: NoteType
  content: string
}

export interface NoteComposerProps {
  tripId: string
  /** Opens as a sheet; caller controls whether the composer is shown (e.g. behind a "Post a note" button). */
  onPosted?: () => void
  onCancel?: () => void
  /** Type pre-selected on open, e.g. "announcement" when launched from "Post a note" on Today. Defaults to "note". */
  defaultType?: NoteType
}

/**
 * Note/announcement composer (Form & Flow Standard compliant): type
 * selector, 1000-char-counted content via TextArea's showCount, draft
 * persistence, dirty-close guard.
 */
export function NoteComposer({ tripId, onPosted, onCancel, defaultType = 'note' }: NoteComposerProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const createNote = useCreateNote(tripId)

  const draftKey = `note-composer:${tripId}`
  const emptyValues: NoteFormValues = { noteType: defaultType, content: '' }
  const { values, updateField, clearDraft } = useFormDraft<NoteFormValues>(draftKey, emptyValues)

  const isDirty = values.content.trim().length > 0 || values.noteType !== defaultType
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isDirty)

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
      await createNote.mutateAsync({
        user_id: user.id,
        note_type: values.noteType,
        content: values.content.trim(),
      })
      clearDraft()
      showToast({ type: 'success', message: 'Note posted' })
      onPosted?.()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't post note", description: (err as Error).message })
    }
  }

  // A sheet, not an inline card: its buttons stay pinned above the phone's bottom bar and keyboard.
  return (
    <>
      <Modal isOpen onClose={handleCancel} closeDisabled={createNote.isPending} title={SHEET_TITLE[values.noteType]}>
        <SheetForm onSubmit={handleSubmit} submitLabel="Post" pending={createNote.isPending} missing={missing} onCancel={handleCancel}>
          <div>
            <span className="mb-2 block text-meta font-semibold text-[var(--text-primary)]">Type</span>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(NOTE_TYPE_CONFIG) as NoteType[]).map((type) => (
                <Chip key={type} selected={values.noteType === type} onClick={() => updateField('noteType', type)}>
                  {NOTE_TYPE_CONFIG[type].label}
                </Chip>
              ))}
            </div>
          </div>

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
          />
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
