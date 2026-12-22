import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Button, EmptyState, Modal, Skeleton, useToast } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useNotes, useDeleteNote } from '../../../lib/queries/useNotes'
import { NoteCard, NoteComposer, sortNotesForDisplay } from '../../notes'
import type { Trip, TripNoteWithUser } from '../../../types'

const COLLAPSED_COUNT = 3

export interface AnnouncementsSectionProps {
  trip: Trip
  isOrganizer: boolean
  /** The trip is over: fold the old announcements behind one line instead of leading with them. */
  collapseOld?: boolean
}

/**
 * Announcements/notes feed + composer, absorbed into Today (the Notes tab
 * died in the v2.1 nav rework — UX_REDESIGN "What dies"). Announcements
 * pin first via sortNotesForDisplay; the feed collapses past the top 3.
 */
export function AnnouncementsSection({ trip, isOrganizer, collapseOld = false }: AnnouncementsSectionProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: notes, isLoading, isError, refetch } = useNotes(trip.id)
  const deleteNote = useDeleteNote(trip.id)

  const readOnly = !!tripWriteState(trip).readOnly
  const [composerOpen, setComposerOpen] = useState(false)
  // Focus goes back to whichever button opened the composer. Done here: the sheet's own record of it is lost when the page behind turns inert.
  const openerRef = useRef<HTMLElement | null>(null)
  const openComposer = (event: MouseEvent<HTMLElement>) => {
    openerRef.current = event.currentTarget
    setComposerOpen(true)
  }
  useEffect(() => {
    if (composerOpen) return
    const opener = openerRef.current
    openerRef.current = null
    if (opener?.isConnected) opener.focus({ preventScroll: true })
  }, [composerOpen])
  const [showAll, setShowAll] = useState(false)
  const [expandedOld, setExpandedOld] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<TripNoteWithUser | null>(null)

  const sorted = useMemo(() => sortNotesForDisplay(notes ?? []), [notes])
  const visible = showAll ? sorted : sorted.slice(0, COLLAPSED_COUNT)

  const handleDelete = async () => {
    if (!pendingDelete) return
    try {
      await deleteNote.mutateAsync(pendingDelete.id)
      showToast({ type: 'success', message: 'Note deleted' })
      setPendingDelete(null)
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete note", description: (err as Error).message })
    }
  }

  if (collapseOld && !expandedOld && !composerOpen) {
    const count = sorted.length
    if (!isLoading && count === 0) return null
    return (
      <button
        type="button"
        onClick={() => setExpandedOld(true)}
        className="w-full text-left rounded-[var(--radius-lg)] border border-[var(--border-subtle)] bg-[var(--surface-raised)] px-4 py-2.5 flex items-center justify-between gap-3 hover:border-[var(--border-default)] transition-colors"
      >
        <span className="text-sm text-[var(--text-primary)]">📣 Notes from the trip{count > 0 ? ` (${count})` : ''}</span>
        <span className="text-sm text-[var(--text-muted)]">Show</span>
      </button>
    )
  }

  return (
    <section aria-label="Announcements" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-[var(--text-muted)] uppercase tracking-wide">Announcements</h2>
        {!readOnly && (
          // Stays in place behind the composer sheet, so focus has somewhere to come back to.
          <Button size="sm" variant="ghost" onClick={openComposer}>
            + Post
          </Button>
        )}
      </div>

      {composerOpen && (
        <NoteComposer
          tripId={trip.id}
          defaultType="announcement"
          onPosted={() => setComposerOpen(false)}
          onCancel={() => setComposerOpen(false)}
        />
      )}

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton variant="list" lines={2} />
        </div>
      ) : isError ? (
        <EmptyState
          compact
          icon="⚠️"
          title="Couldn't load notes"
          description="Couldn't load this trip's notes."
          action={
            <Button size="sm" variant="secondary" onClick={() => refetch()}>
              Try again
            </Button>
          }
        />
      ) : sorted.length === 0 ? (
        <p className="text-sm text-[var(--text-muted)]">
          Nothing posted yet.{' '}
          {!readOnly && (
            <button className="text-[var(--text-accent)] hover:underline" onClick={openComposer}>
              Share an update with the group →
            </button>
          )}
        </p>
      ) : (
        <div className="space-y-2">
          {visible.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              canDelete={!readOnly && (user?.id === note.user_id || isOrganizer)}
              onDelete={setPendingDelete}
            />
          ))}
          {sorted.length > COLLAPSED_COUNT && (
            <button
              className="w-full text-center text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)] py-1"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show fewer' : `Show all (${sorted.length})`}
            </button>
          )}
        </div>
      )}

      {pendingDelete && (
        <Modal isOpen onClose={() => setPendingDelete(null)} size="sm" title="Delete this note?">
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">This can't be undone.</p>
            <div className="flex justify-end gap-3">
              <Button variant="ghost" onClick={() => setPendingDelete(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={handleDelete} isLoading={deleteNote.isPending}>
                Delete note
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
