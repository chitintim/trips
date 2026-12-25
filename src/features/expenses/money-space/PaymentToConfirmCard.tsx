import { Button, useToast } from '../../../components/ui'
import { useReceiverDisputeReceipt, useUpdateSettlementStatus, type Settlement } from '../../../lib/queries/useSettlements'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoney } from '../lib/formatMoney'
import { ConfirmBody } from '../settle-up/view/ConfirmBody'
import type { ReceiverWords } from '../settle-up/confirmPayments'

export interface PaymentToConfirmCardProps {
  tripId: string
  settlement: Settlement
  payerName: string
  receiverName: string
  baseCurrency: string
  /** Only the first of several waiting payments has the filled button. */
  primary: boolean
  /** The database knows "It hasn't arrived". */
  canDispute: boolean
  /** What the payment means if it arrived and if it did not. */
  words: ReceiverWords | null
}

/** Somebody says they paid you: it comes first on Money. The same two writes as on Settle up. */
export function PaymentToConfirmCard({ tripId, settlement, payerName, receiverName, baseCurrency, primary, canDispute, words }: PaymentToConfirmCardProps) {
  const { showToast } = useToast()
  const updateStatus = useUpdateSettlementStatus(tripId)
  const dispute = useReceiverDisputeReceipt(tripId)
  const logActivity = useTripActivityLog(tripId)
  const day = formatInstantDay(settlement.settled_at, deviceZone())

  const currency = settlement.currency || baseCurrency
  // Awaited, not given to `mutate`: the card leaves the screen as the payment is shown confirmed, and `mutate`'s callbacks are dropped with it.
  const confirm = () =>
    void updateStatus.mutateAsync({ settlementId: settlement.id, status: 'confirmed' }).then(
      () => logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: settlement.id, label: `${payerName} → ${receiverName}` } }), // design-ok: stored label, the same as Settle up writes
      (err) => showToast({ type: 'error', message: "Couldn't confirm payment", description: friendlyMessage(err) })
    )

  return (
    <div className="space-y-2">
      <div>
        <p className="break-words text-body font-semibold text-[var(--text-primary)]">
          {payerName} says they sent you {formatMoney(settlement.amount, currency)}
        </p>
        <p className="text-meta text-[var(--text-muted)]">{settlement.payment_method ? `By ${settlement.payment_method} on ${day}` : `On ${day}`}</p>
      </div>
      <ConfirmBody words={words} note={settlement.notes ? `Note from ${payerName}: "${settlement.notes}"` : null} />
      {/* Side by side where they fit, so the list below starts higher. */}
      <div className="flex flex-wrap gap-2">
        {/* one-primary: the caller fills only the first card */}
        <Button write variant={primary ? 'primary' : 'secondary'} className="max-w-full flex-auto" isLoading={updateStatus.isPending} onClick={confirm}>
          Confirm received
        </Button>
        {canDispute && (
          <Button write
            variant="quiet"
            className="max-w-full flex-auto"
            isLoading={dispute.isPending}
            onClick={() => dispute.mutate(settlement.id, { onError: (err) => showToast({ type: 'error', message: "Couldn't save that", description: friendlyMessage(err) }) })}
          >
            It hasn't arrived
          </Button>
        )}
      </div>
    </div>
  )
}
