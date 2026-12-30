import { useState } from 'react'
import { Button, Modal, useToast } from '../../../components/ui'
import { useRemoveRecordedPayment } from '../../../lib/queries/useRecordPayment'
import { REMOVE_PAYMENT_TITLE, removePaymentBody, removePaymentErrorMessage } from './recordPaymentLogic'

/**
 * "Remove this payment" for a payment someone recorded by hand that has already been received (the payer's still-waiting ones go through DisputeActions).
 * Offered to the receiver, an organiser and a site admin, with no time limit (the database decides: `delete_recorded_payment`), and never while balances are frozen.
 */
export function RemoveRecordedPaymentButton({ tripId, settlementId, receiverName, toReceiver, which }: { tripId: string; settlementId: string; receiverName: string; /** The viewer is the one who received it. */ toReceiver: boolean; which?: string }) {
  const { showToast } = useToast()
  const remove = useRemoveRecordedPayment(tripId)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="space-y-2">
      <Button size="sm" variant="danger-quiet" aria-label={which && `Remove this payment, ${which}`} onClick={() => { setError(null); setOpen(true) }}>
        Remove this payment
      </Button>
      {error && <p className="text-meta text-[var(--text-danger)]" role="alert">{error}</p>}
      <Modal isOpen={open} onClose={() => (remove.isPending ? undefined : setOpen(false))} title={REMOVE_PAYMENT_TITLE} size="sm">
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">{removePaymentBody(receiverName, true, toReceiver)}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={remove.isPending}>Keep it</Button>
            <Button
              variant="danger"
              isLoading={remove.isPending}
              onClick={() =>
                remove.mutate(settlementId, {
                  onSuccess: () => { setOpen(false); showToast({ type: 'success', message: 'Payment removed' }) },
                  onError: (err) => { setOpen(false); setError(removePaymentErrorMessage(err, toReceiver ? undefined : receiverName)) },
                })
              }
            >
              Remove payment
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
