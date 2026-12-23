import { Banner, Button, Card, useToast } from '../../../components/ui'
import { useReceiverDisputeReceipt, useUpdateSettlementStatus, type Settlement } from '../../../lib/queries/useSettlements'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoney } from '../lib/formatMoney'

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
  /** What the balances suggest today, when that is no longer the amount marked paid. */
  mismatch?: number
}

/** Somebody says they paid you: it comes first on Money. The same two writes as on Settle up. */
export function PaymentToConfirmCard({ tripId, settlement, payerName, receiverName, baseCurrency, primary, canDispute, mismatch }: PaymentToConfirmCardProps) {
  const { showToast } = useToast()
  const updateStatus = useUpdateSettlementStatus(tripId)
  const dispute = useReceiverDisputeReceipt(tripId)
  const logActivity = useTripActivityLog(tripId)
  const day = formatInstantDay(settlement.settled_at, deviceZone())

  const currency = settlement.currency || baseCurrency
  const confirm = () =>
    updateStatus.mutate(
      { settlementId: settlement.id, status: 'confirmed' },
      {
        onSuccess: () => logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: settlement.id, label: `${payerName} → ${receiverName}` } }), // design-ok: stored label, the same as Settle up writes
        onError: (err) => showToast({ type: 'error', message: "Couldn't confirm payment", description: friendlyMessage(err) }),
      }
    )

  return (
    <Card className="space-y-3">
      <div>
        <p className="break-words text-body font-semibold text-[var(--text-primary)]">
          {payerName} says they paid you {formatMoney(settlement.amount, currency)}
        </p>
        <p className="text-meta text-[var(--text-muted)]">{settlement.payment_method ? `By ${settlement.payment_method} on ${day}` : `On ${day}`}</p>
      </div>
      {(settlement.notes || mismatch !== undefined) && (
        <Banner tone={mismatch === undefined ? 'neutral' : 'warn'}>
          {settlement.notes && <p>Note from {payerName}: "{settlement.notes}"</p>}
          {mismatch !== undefined && (
            <p>
              Expenses changed since this was marked paid — the current balance suggests {formatMoney(mismatch, currency)} instead of {formatMoney(settlement.amount, currency)}. This record is kept — an organiser should review before confirming.
            </p>
          )}
        </Banner>
      )}
      {/* one-primary: the caller fills only the first card */}
      <Button write variant={primary ? 'primary' : 'secondary'} fullWidth isLoading={updateStatus.isPending} onClick={confirm}>
        Confirm received
      </Button>
      {canDispute && (
        <Button write
          variant="quiet"
          fullWidth
          isLoading={dispute.isPending}
          onClick={() => dispute.mutate(settlement.id, { onError: (err) => showToast({ type: 'error', message: "Couldn't save that", description: friendlyMessage(err) }) })}
        >
          It hasn't arrived
        </Button>
      )}
    </Card>
  )
}
