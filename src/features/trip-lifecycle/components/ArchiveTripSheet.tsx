import { Button, Modal, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { useSetTripArchived } from '../lib/useTripLifecycle'

/** Confirms archiving (or unarchiving). Reversible, and says so. */
export function ArchiveTripSheet({ tripId, tripName, archived, onClose }: { tripId: string; tripName: string; archived: boolean; onClose: () => void }) {
  const { showToast } = useToast()
  const set = useSetTripArchived(tripId)

  const run = async () => {
    try {
      await set.mutateAsync(!archived)
      showToast({ type: 'success', message: archived ? `${tripName} is back` : `${tripName} is archived` })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  return (
    <Modal isOpen onClose={onClose} size="sm" title={archived ? 'Unarchive this trip?' : 'Archive this trip?'}>
      <div className="space-y-4">
        {archived ? (
          <p className="text-sm text-[var(--text-secondary)]">
            {tripName} goes back to everyone’s list and can be changed again. Reminder emails carry on where they are switched on.
          </p>
        ) : (
          <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-secondary)]">
            <li>It moves to everyone’s “Archived” list and can still be read, money included.</li>
            <li>Nothing can be added or changed: no expenses, answers, plans, invites or new payments. A payment already marked as paid can still be confirmed.</li>
            <li>No reminder emails are sent.</li>
            <li>An organiser can unarchive it at any time.</li>
          </ul>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={set.isPending}>
            Cancel
          </Button>
          <Button onClick={run} isLoading={set.isPending}>
            {archived ? 'Unarchive' : 'Archive'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
