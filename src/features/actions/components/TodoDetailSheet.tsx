import { useState } from 'react'
import { Button, LinkifiedText, Modal } from '../../../components/ui'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { leftLabel, TICKS_WHEN_ANSWERED, NO_LONGER_NEEDED, UNCLAIM_LABEL, doneCountLabel, whoLabel } from '../lib/todoLabels'
import { canEditOrDelete, canUnclaim, dueChip, isHeldForViewer } from '../lib/todoModel'
import type { TodoView, Viewer } from '../lib/todoModel'
import { firstNameIn, shownTitle } from '../lib/todoText'
import { WholeParts } from './WholeParts'

export interface TodoDetailSheetProps {
  view: TodoView
  participants: ParticipantWithUser[]
  viewer: Viewer
  holding: boolean
  busy: boolean
  onClose: () => void
  onUnclaim: () => void
  onEdit: () => void
  onDelete: () => void
}

/** One to-do: its notes, who it is for and who is left, and edit, give back, delete. */
export function TodoDetailSheet({ view, participants, viewer, holding, busy, onClose, onUnclaim, onEdit, onDelete }: TodoDetailSheetProps) {
  const [confirming, setConfirming] = useState(false)
  const chip = dueChip(view, viewer.finished, viewer.today, isHeldForViewer(view, viewer, holding))
  const mine = !!viewer.userId && view.assigneeId === viewer.userId
  const who = mine ? 'You' : whoLabel(view.mode === 'anyone' && view.assigneeId ? 'person' : view.mode, firstNameIn(participants, view.assigneeId))
  const left = view.leftIds.map((id) => firstNameIn(participants, id) ?? 'Someone')
  const editable = canEditOrDelete(view, viewer)

  return (
    <Modal isOpen onClose={onClose} size="sm" title="To-do">
      <div className="space-y-4">
        <div className="space-y-1">
          <LinkifiedText as="p" text={shownTitle(view.title)} className="break-words text-body font-semibold text-[var(--text-primary)]" />
          <p className="text-meta text-[var(--text-muted)]">
            {[who, view.mode === 'everyone' ? doneCountLabel(view.doneIds.length, view.total) : null, view.done ? 'Done' : null].filter(Boolean).join(' · ')}
            {!view.done && chip && (
              <>
                {' · '}
                <WholeParts text={chip.label} />
              </>
            )}
          </p>
          {view.mode === 'everyone' && left.length > 0 && !view.done && <p className="break-words text-meta text-[var(--text-muted)]">{leftLabel(left)}</p>}
          {view.sectionId && <p className="text-meta text-[var(--text-muted)]">{view.noLongerNeeded ? NO_LONGER_NEEDED : TICKS_WHEN_ANSWERED}</p>}
        </div>
        {view.notes && <LinkifiedText as="p" text={view.notes} className="break-words text-body text-[var(--text-secondary)]" />}

        {confirming ? (
          <div className="space-y-3">
            <p className="text-body text-[var(--text-primary)]">Delete this to-do?</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" onClick={onDelete} disabled={busy}>
                Delete
              </Button>
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {canUnclaim(view, viewer) && (
              <Button variant="secondary" onClick={onUnclaim} disabled={busy}>
                {UNCLAIM_LABEL}
              </Button>
            )}
            {editable && (
              <>
                <Button variant="secondary" onClick={onEdit}>
                  Edit
                </Button>
                <Button variant="danger-quiet" onClick={() => setConfirming(true)}>
                  Delete
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
