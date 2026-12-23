import { useState } from 'react'
import { Banner, Button, Input, Modal, SheetForm, Skeleton, useToast } from '../../../components/ui'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { deleteRefusal, nameMatches } from '../lib/lifecycle'
import { useDeleteCheck, useDeleteTrip } from '../lib/useTripLifecycle'

interface Props {
  tripId: string
  tripName: string
  onClose: () => void
  onDeleted: () => void
  /** Offered instead when the trip cannot be deleted. */
  onArchiveInstead?: () => void
}

/** Permanent delete: says what goes, asks for the trip's name, and offers archiving when the rules say no. */
export function DeleteTripSheet({ tripId, tripName, onClose, onDeleted, onArchiveInstead }: Props) {
  const { showToast } = useToast()
  const check = useDeleteCheck(tripId)
  const del = useDeleteTrip(tripId)
  const [typed, setTyped] = useState('')

  // An answer that is not the check's own shape says nothing about the trip.
  const data = typeof check.data?.can_delete === 'boolean' ? check.data : undefined
  const refusal = data ? deleteRefusal(data) : null
  const override = !!data && !data.can_delete && data.override_available
  // Never a confirm without knowing what goes: no counts means nothing was checked.
  const counts = data?.counts && [data.counts.people, data.counts.expenses, data.counts.payments].every(Number.isFinite) ? data.counts : null

  const run = async () => {
    if (!nameMatches(typed, tripName)) return
    try {
      await del.mutateAsync({ name: typed, testOverride: override })
      showToast({ type: 'success', message: `${tripName} is deleted` })
      onDeleted()
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }

  const refused = !check.isLoading && (!data || !!refusal)
  const unchecked = "Couldn't check what's on this trip"
  const offerArchive = refused && !!onArchiveInstead && !!data && data.reason !== 'not_allowed'

  return (
    <Modal
      isOpen
      onClose={onClose}
      size="sm"
      title="Delete this trip?"
      footer={
        offerArchive ? (
          <Button type="button" variant="primary" fullWidth onClick={onArchiveInstead}>
            Archive instead
          </Button>
        ) : undefined
      }
    >
      {check.isLoading ? (
        <Skeleton variant="text" lines={3} />
      ) : !data || refusal || !counts ? (
        <p role="alert" className="text-body text-[var(--text-secondary)]">
          {refusal ?? (check.error ? `${unchecked}. ${friendlyMessage(check.error)}` : `${unchecked}, so it can’t be deleted now. Close this and try again.`)}
        </p>
      ) : (
        <SheetForm onSubmit={run} submitLabel="Delete for ever" submitVariant="danger" onCancel={onClose} pending={del.isPending} missing={nameMatches(typed, tripName) ? null : { text: "Type the trip's name to confirm.", field: 'delete-trip-name' }}>
          <Banner tone="danger">
            <p>
              This removes {tripName} for everyone: its people, plan, questions, bookings, to-dos, messages, expenses, payments and receipt files. It can’t be undone.
            </p>
            <p className="mt-2">
              On it now: {counts.people} {counts.people === 1 ? 'person' : 'people'}, {counts.expenses} {counts.expenses === 1 ? 'expense' : 'expenses'},{' '}
              {counts.payments} {counts.payments === 1 ? 'payment' : 'payments'}.
            </p>
            {override && <p className="mt-2">It has money on it, but everyone on it is a test account or you, so as site admin you may delete it.</p>}
          </Banner>
          <Input id="delete-trip-name" label={`Type “${tripName}” to confirm`} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </SheetForm>
      )}
    </Modal>
  )
}
