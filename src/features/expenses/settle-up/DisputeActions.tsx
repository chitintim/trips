import { useState } from 'react'
import { Button, Modal, useToast } from '../../../components/ui'
import { useAskReceiverAgain, useReceiverDisputeReceipt, useRetractPayment } from '../../../lib/queries/useSettlements'
import { ACTION_LABELS, RETRACT_CONFIRM_TITLE, askedAgainNote, retractConfirmBody, type DisputeAction, type DisputeView } from './paymentDispute'
import { useRemoveRecordedPayment } from '../../../lib/queries/useRecordPayment'
import { REMOVE_PAYMENT_TITLE, removePaymentBody, removePaymentErrorMessage } from './recordPaymentLogic'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

interface DisputeActionsProps {
  tripId: string
  settlementId: string
  payerName: string
  receiverName: string
  view: DisputeView
  /** An organizer recorded this payment as paid for the payer (the undo dialog says so). */
  recordedOnBehalf?: boolean
  /** The payment was recorded with "Record a payment": there is no suggestion to go back to, so "I haven't paid yet" becomes "Remove this payment". */
  recordedByHand?: boolean
  /** The viewer is the one who sent it: their button says they are taking it back, an organiser's says it is removed. */
  sentByViewer?: boolean
}

/** The status line, quiet "It hasn't arrived", "ask again" and "I haven't paid yet" for one payment row. */
export function DisputeActions({ tripId, settlementId, receiverName, view, recordedOnBehalf = false, recordedByHand = false, sentByViewer = false }: DisputeActionsProps) {
  const { showToast } = useToast()
  const dispute = useReceiverDisputeReceipt(tripId)
  const askAgain = useAskReceiverAgain(tripId)
  const retract = useRetractPayment(tripId)
  const removeRecorded = useRemoveRecordedPayment(tripId)
  const [confirmRetract, setConfirmRetract] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // a refusal stays on screen although the refresh after it may leave nothing else to offer (the payment was confirmed meanwhile)
  if (!view.statusLine && view.actions.length === 0 && !view.helpText && !error) return null
  const busy = dispute.isPending || askAgain.isPending || retract.isPending || removeRecorded.isPending

  const run = (a: DisputeAction) => {
    setError(null)
    setNote(null)
    if (a === 'retract') return setConfirmRetract(true)
    const onError = (err: unknown) => setError(friendlyMessage(err))
    if (a === 'not_arrived') dispute.mutate(settlementId, { onError })
    else
      askAgain.mutate(
        { settlementId, receiverName },
        // onSuccess runs only when payment-notice answered 200: never claim "asked" for a refusal or a failure.
        { onSuccess: () => { setNote(askedAgainNote(receiverName)); showToast({ type: 'success', message: askedAgainNote(receiverName) }) }, onError }
      )
  }

  return (
    <div className="space-y-2">
      {view.statusLine && <p className="text-meta font-medium text-[var(--text-warn)]">{view.statusLine}</p>}
      {view.helpText && <p className="text-meta text-[var(--text-muted)]">{view.helpText}</p>}
      {view.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {view.actions.map((a) => (
            <Button
              key={a}
              size="sm"
              variant={a === 'ask_again' || (a === 'retract' && view.statusLine) ? 'secondary' : 'quiet'}
              disabled={busy}
              isLoading={(a === 'not_arrived' && dispute.isPending) || (a === 'ask_again' && askAgain.isPending)}
              onClick={() => run(a)}
            >
              {a === 'retract' && recordedByHand && !sentByViewer ? 'Remove this payment' : ACTION_LABELS[a]}
            </Button>
          ))}
        </div>
      )}
      {note && <p className="text-meta text-[var(--text-secondary)]" role="status">{note}</p>}
      {error && <p className="text-meta text-[var(--text-danger)]" role="alert">{error}</p>}
      <Modal isOpen={confirmRetract} onClose={() => ((retract.isPending || removeRecorded.isPending) ? undefined : setConfirmRetract(false))} title={recordedByHand ? REMOVE_PAYMENT_TITLE : RETRACT_CONFIRM_TITLE} size="sm">
        <div className="space-y-4">
          <p className="text-body text-[var(--text-secondary)]">{recordedByHand ? removePaymentBody(receiverName, false) : retractConfirmBody(receiverName, recordedOnBehalf)}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmRetract(false)} disabled={retract.isPending || removeRecorded.isPending}>Keep it</Button>
            <Button
              variant={recordedByHand ? 'danger' : 'primary'}
              isLoading={retract.isPending || removeRecorded.isPending}
              onClick={() =>
                recordedByHand
                  ? removeRecorded.mutate(settlementId, {
                      onSuccess: () => { setConfirmRetract(false); showToast({ type: 'success', message: 'Payment removed' }) },
                      onError: (err) => { setConfirmRetract(false); setError(removePaymentErrorMessage(err, receiverName)) },
                    })
                  : retract.mutate(settlementId, {
                      onSuccess: () => setConfirmRetract(false),
                      onError: (err) => { setConfirmRetract(false); setError(friendlyMessage(err)) },
                    })
              }
            >
              {recordedByHand ? 'Remove payment' : ACTION_LABELS.retract}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
