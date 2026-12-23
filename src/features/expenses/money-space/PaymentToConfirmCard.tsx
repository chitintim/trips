import { Banner, Button, Card, useToast } from '../../../components/ui'
import { useReceiverDisputeReceipt, useUpdateSettlementStatus, type Settlement } from '../../../lib/queries/useSettlements'
import { useTripActivityLog } from '../../organizer/lib/activity'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { friendlyMessage } from '../../../lib/errors/friendlyError'
import { formatMoney } from '../lib/formatMoney'
import { pendingDifference } from '../settle-up/pendingDifference'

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
  const difference = mismatch === undefined ? null : pendingDifference({ payerName, receiver: 'you', paid: settlement.amount, suggested: mismatch, currency })
  const confirm = () =>
    updateStatus.mutate(
      { settlementId: settlement.id, status: 'confirmed' },
      {
        onSuccess: () => logActivity({ verb: 'settlement_confirmed', entity: { type: 'settlement', id: settlement.id, label: `${payerName} → ${receiverName}` } }), // design-ok: stored label, the same as Settle up writes
        onError: (err) => showToast({ type: 'error', message: "Couldn't confirm payment", description: friendlyMessage(err) }),
      }
    )

  return (
    <Card className="space-y-2 py-3">
      <div>
        <p className="break-words text-body font-semibold text-[var(--text-primary)]">
          {payerName} says they paid you {formatMoney(settlement.amount, currency)}
        </p>
        <p className="text-meta text-[var(--text-muted)]">{settlement.payment_method ? `By ${settlement.payment_method} on ${day}` : `On ${day}`}</p>
      </div>
      {/* A part payment with no note is one quiet line; a box only for a note or a mismatch. */}
      {!settlement.notes && difference?.partOnly && (
        // Its two sentences, each on its own, so neither is a long run of small text and the list below starts no lower.
        <div className="text-meta text-[var(--text-secondary)]">
          {difference.text.split(/(?<= to settle up\.) /).map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
        </div>
      )}
      {(settlement.notes || (difference && !difference.partOnly)) && (
        <Banner tone={difference && !difference.partOnly ? 'warn' : 'neutral'}>
          {settlement.notes && <p>Note from {payerName}: "{settlement.notes}"</p>}
          {difference && <p>{difference.text}</p>}
        </Banner>
      )}
      {/* Side by side where they fit, so the list below starts higher. */}
      <div className="flex flex-wrap gap-2">
        {/* one-primary: the caller fills only the first card */}
        <Button write variant={primary ? 'primary' : 'secondary'} className="flex-1 whitespace-nowrap" isLoading={updateStatus.isPending} onClick={confirm}>
          Confirm received
        </Button>
        {canDispute && (
          <Button write
            variant="quiet"
            className="flex-1 whitespace-nowrap"
            isLoading={dispute.isPending}
            onClick={() => dispute.mutate(settlement.id, { onError: (err) => showToast({ type: 'error', message: "Couldn't save that", description: friendlyMessage(err) }) })}
          >
            It hasn't arrived
          </Button>
        )}
      </div>
    </Card>
  )
}
