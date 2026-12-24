import { loadView } from '../../../lib/queries/loadView'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Button, Card, Disclosure, Icon, Modal, Section, Skeleton, useToast, CardFoot } from '../../../components/ui'
import { useAuth } from '../../../hooks/useAuth'
import { useNotes, useDeleteNote } from '../../../lib/queries/useNotes'
import { NoteCard, NoteComposer, sortNotesForDisplay } from '../../notes'
import type { Trip, TripNoteWithUser } from '../../../types'
import { NOTES_ANCHOR } from '../../search/showNotes'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

export interface AnnouncementsSectionProps {
  trip: Trip
  isOrganizer: boolean
  /** The trip is over: the notes are history, so they are a closed row inside "Looking back" instead of a section. */
  lookingBack?: boolean
  /** The trip is under way: every pinned note shows, each with a "Copy". */
  onTrip?: boolean
}

/**
 * "Latest note" (on the trip: every pinned note) with "All notes", and the composer. Pinned notes come first via sortNotesForDisplay.
 */
export function AnnouncementsSection({ trip, isOrganizer, lookingBack = false, onTrip = false }: AnnouncementsSectionProps) {
  const { user } = useAuth()
  const { showToast } = useToast()
  const notesQuery = useNotes(trip.id)
  const { data: notes, refetch } = notesQuery
  const view = loadView(notesQuery)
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
  const [pendingDelete, setPendingDelete] = useState<TripNoteWithUser | null>(null)

  const sorted = useMemo(() => sortNotesForDisplay(notes ?? []), [notes])
  const pinned = onTrip ? sorted.filter((n) => n.note_type === 'announcement') : []
  const top = pinned.length > 0 ? pinned : sorted.slice(0, 1)
  const visible = showAll || lookingBack ? sorted : top

  const handleDelete = async () => {
    if (!pendingDelete) return
    try {
      await deleteNote.mutateAsync(pendingDelete.id)
      showToast({ type: 'success', message: 'Note deleted' })
      setPendingDelete(null)
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete note", description: friendlyMessage(err) })
    }
  }

  // Stays in place behind the composer sheet, so focus has somewhere to come back to.
  const post = !readOnly && (
    <CardFoot className="!justify-end">
      <Button write size="sm" variant="quiet" leftIcon={<Icon name="add" size={20} />} onClick={openComposer}>
        Post a note
      </Button>
    </CardFoot>
  )

  const list = view === 'loading' ? (
    <div className="p-4">
      <Skeleton variant="list" lines={1} />
    </div>
  ) : view === 'failed' ? (
    <div className="space-y-3 p-4">
      <p className="text-body text-[var(--text-primary)]">Couldn't load this trip's notes.</p>
      <Button variant="secondary" onClick={() => refetch()}>
        Try again
      </Button>
    </div>
  ) : sorted.length === 0 ? (
    <p className="p-4 text-body text-[var(--text-muted)]">Nothing posted yet.</p>
  ) : (
    visible.map((note) => (
      <NoteCard key={note.id} note={note} copy={onTrip && note.note_type === 'announcement'} canDelete={!readOnly && (user?.id === note.user_id || isOrganizer)} onDelete={setPendingDelete} />
    ))
  )

  const sheets = (
    <>
      {composerOpen && (
        <NoteComposer tripId={trip.id} onPosted={() => setComposerOpen(false)} onCancel={() => setComposerOpen(false)} />
      )}
      {pendingDelete && (
        <Modal isOpen onClose={() => setPendingDelete(null)} size="sm" title="Delete this note?">
          <div className="space-y-4">
            <p className="text-body text-[var(--text-secondary)]">This can't be undone.</p>
            <div className="flex flex-wrap gap-3">
              <Button fullWidth variant="secondary" onClick={() => setPendingDelete(null)}>
                Keep it
              </Button>
              <Button fullWidth variant="danger" onClick={handleDelete} isLoading={deleteNote.isPending}>
                Delete note
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )

  if (lookingBack) {
    if (view === 'ready' && sorted.length === 0 && !composerOpen) return null
    return (
      <div id={NOTES_ANCHOR} className="row-line">
        <Disclosure
          title={
            <span className="flex items-center gap-3">
              <Icon name="note" className="text-[var(--text-muted)]" />
              Notes from the trip
            </span>
          }
        >
          <div className="inset-line">
            {list}
            {post}
          </div>
        </Disclosure>
        {sheets}
      </div>
    )
  }

  if (readOnly && view === 'ready' && sorted.length === 0) return null

  return (
    <Section
      id={NOTES_ANCHOR}
      title={pinned.length > 0 ? 'Pinned notes' : 'Latest note'}
      action={
        sorted.length > top.length ? (
          <Button size="sm" variant="quiet" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? (pinned.length > 0 ? 'Pinned only' : 'Latest only') : `All notes (${sorted.length})`}
          </Button>
        ) : undefined
      }
    >
      <Card noPadding>
        {list}
        {post}
      </Card>
      {sheets}
    </Section>
  )
}
