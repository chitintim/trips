import { MetaText } from '../../../components/ui/MetaText'
import { IconButton, Markdown } from '../../../components/ui'
import { CopyText } from '../../../components/ui/CopyText'
import { NOTE_TYPE_CONFIG, formatRelativeTime } from '../lib/noteSorting'
import type { TripNoteWithUser } from '../../../types'
import { isOptimisticId } from '../../../lib/queries/insertIdempotent'

export interface NoteCardProps {
  note: TripNoteWithUser
  canDelete: boolean
  onDelete: (note: TripNoteWithUser) => void
  /** A "Copy" for the whole note: a pinned note on the trip often holds an address or a code. */
  copy?: boolean
}

/**
 * One note inside a <Card noPadding>: who, what kind and when, the text, and a delete button for its author or an organiser. A hairline divides it from
 * the one above.
 */
export function NoteCard({ note, canDelete, onDelete, copy = false }: NoteCardProps) {
  // A note that is still being saved has a placeholder id; it cannot be deleted until the real row is there.
  const saving = isOptimisticId(note.id)

  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-4 row-line p-4">
      <div className="text-room space-y-1">
        <p className="break-words text-meta text-[var(--text-muted)]">
          <MetaText
            parts={[
              <span className="font-semibold text-[var(--text-primary)]">{note.user?.full_name || 'Someone'}</span>,
              NOTE_TYPE_CONFIG[note.note_type].label,
              saving ? 'Saving…' : formatRelativeTime(note.created_at),
            ]}
          />
        </p>
        {/* A web address may break anywhere it has to; a link made of words breaks between them, like any words. */}
        <Markdown className="break-words text-body text-[var(--text-primary)] [&_a]:[overflow-wrap:anywhere] [&_a]:[word-break:normal]">{note.content}</Markdown>
        {copy && (
          <div className="-ml-3 !mt-2">
            <CopyText text={note.content} what="note" />
          </div>
        )}
      </div>
      {canDelete && <IconButton icon="delete" label="Delete note" tone="danger" disabled={saving} onClick={() => onDelete(note)} className="-mr-2 -mt-2 ml-auto" />}
    </div>
  )
}
