import { useState } from 'react'
import { Button, Modal, useToast } from '../../../components/ui'
import { useRemoveRecordedPayment } from '../../../lib/queries/useRecordPayment'
import { REMOVE_PAYMENT_TITLE, removePaymentBody, removePaymentErrorMessage } from './recordPaymentLogic'

/**
 * "Remove this payment" for a payment someone recorded by hand that has already been received (the payer's still-waiting ones go through DisputeActions).
 * The database decides who may: whoever recorded it within 24 hours, an organiser or an admin, and never while balances are frozen.
 */
export function RemoveRecordedPaymentButton({ tripId, settlementId, receiverName }: { tripId: string; settlementId: string; receiverName: string }) {
  const { showToast } = useToast()
  const remove = useRemoveRecordedPayment(tripId)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="pl-9 pt-0.5 space-y-1.5">
      <Button size="sm" variant="ghost" onClick={() => { setError(null); setOpen(true) }}>
        Remove this payment
      </Button>
      {error && <p className="text-xs text-danger-700 dark:text-danger-300" role="alert">{error}</p>}
      <Modal isOpen={open} onClose={() => (remove.isPending ? undefined : setOpen(false))} title={REMOVE_PAYMENT_TITLE} size="sm">
        <div className="space-y-3">
          <p className="text-sm text-[var(--text-secondary)]">{removePaymentBody(receiverName, true)}</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={remove.isPending}>Cancel</Button>
            <Button
              variant="primary"
              isLoading={remove.isPending}
              onClick={() =>
                remove.mutate(settlementId, {
                  onSuccess: () => { setOpen(false); showToast({ type: 'success', message: 'Payment removed' }) },
                  onError: (err) => { setOpen(false); setError(removePaymentErrorMessage(err)) },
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
