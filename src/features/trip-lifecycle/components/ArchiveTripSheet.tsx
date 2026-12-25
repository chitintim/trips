import { useState } from 'react'
import { Banner, Button, Modal, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoneyMinor } from '../../../lib/money'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import { useSettleRows } from '../../people/lib/useSettleRows'
import { paymentWaitingFor } from '../../expenses/lib/heldWords'
import { useSetTripArchived } from '../lib/useTripLifecycle'

interface Props {
  tripId: string
  tripName: string
  archived: boolean
  onClose: () => void
  /** Kept for the caller; the money is read from the trip itself (`useSettleRows`). */
  baseCurrency?: string
  participants?: ParticipantWithUser[]
  frozen?: boolean
}

/** Confirms archiving (or unarchiving). Reversible, and says so. */
export function ArchiveTripSheet(props: Props) {
  const { tripId, tripName, onClose } = props
  // What the person opened the sheet to do. Somebody else may do it first: the button must not then turn into its opposite.
  const [archived] = useState(props.archived)
  const alreadyDone = props.archived !== archived
  const open = useSettleRows(tripId) ?? []
  const { showToast } = useToast()
  const set = useSetTripArchived(tripId)

  const run = async () => {
    if (alreadyDone) return onClose()
    try {
      await set.mutateAsync(!archived)
      showToast({ type: 'success', message: archived ? `${tripName} is back` : `${tripName} is archived` })
      onClose()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="sm"
      title={alreadyDone ? (archived ? 'Already back on the list' : 'Already archived') : archived ? 'Unarchive this trip?' : 'Archive this trip?'}
      footer={
        alreadyDone ? (
          <Button type="button" variant="secondary" fullWidth onClick={onClose}>
            Close
          </Button>
        ) : (
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={set.isPending}>
            Not now
          </Button>
          <Button type="button" variant="primary" className="flex-1" onClick={run} isLoading={set.isPending}>
            {archived ? 'Unarchive' : 'Archive'}
          </Button>
        </div>
        )
      }
    >
      <div className="space-y-4">
        {alreadyDone ? (
          <p role="status" className="text-body text-[var(--text-primary)]">
            Somebody did it just before you. There's nothing left to do.
          </p>
        ) : archived ? (
          <p className="text-body text-[var(--text-secondary)]">
            {tripName} goes back to everyone’s list and can be changed again. Reminder emails carry on where they are switched on.
          </p>
        ) : (
          <>
          <p className="text-body text-[var(--text-primary)]">Everybody can still read the trip. Nothing on it can be added or edited, and it leaves the list.</p>
          {open.length > 0 && (
            <Banner tone="warn" role="alert" title="Some money isn't settled yet">
              {open
                .filter((r) => !r.held)
                .map((r) => (
                  <p key={`${r.from}:${r.to}`}>
                    {r.fromName} pays {r.toName} {formatMoneyMinor(r.minor, r.currency, { mode: 'exact' })}
                  </p>
                ))}
              {/* still not settled, and nothing for them to pay: said once for each person */}
              {[...new Map(open.filter((r) => r.held).map((r) => [r.fromName, !!r.heldDisputed]))].map(([name, disputed]) => (
                <p key={name}>{paymentWaitingFor(name, disputed)}</p>
              ))}
              <p>Who owes what stays visible, but nobody can record a payment until the trip is unarchived.</p>
            </Banner>
          )}
          <ul className="list-disc space-y-1 pl-6 text-body text-[var(--text-secondary)]">
            <li>A payment already sent can still be confirmed.</li>
            <li>No reminder emails are sent.</li>
            <li>An organiser can find it under “Archived” and unarchive it at any time.</li>
          </ul>
          </>
        )}
      </div>
    </Modal>
  )
}
