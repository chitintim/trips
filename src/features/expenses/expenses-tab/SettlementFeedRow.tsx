import { Icon, Row } from '../../../components/ui'
import { formatMoney } from '../lib/formatMoney'
import { isPendingSettlement } from '../lib/settlementFeed'
import type { Settlement } from '../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'

export interface SettlementFeedRowProps {
  settlement: Settlement
  participantsByUserId: Record<string, ParticipantWithUser>
  baseCurrency: string
  currentUserId: string | undefined
  /** Organisers / admins may read memos on payments between other people. */
  canManage?: boolean
}

/**
 * A payment between people, as a row among the day's expenses (it is not spending). A 'marked_paid' one (not yet confirmed by
 * the receiver) does not count in balances yet, so it says it is waiting: hiding it would invite paying twice.
 */
export function SettlementFeedRow({ settlement, participantsByUserId, baseCurrency, currentUserId, canManage = false }: SettlementFeedRowProps) {
  const nameOf = (userId: string): string => {
    if (currentUserId && userId === currentUserId) return 'You'
    const p = participantsByUserId[userId]
    return p?.user.full_name || p?.user.email || 'Someone'
  }

  const pending = isPendingSettlement(settlement)
  const involvesViewer = currentUserId === settlement.from_user_id || currentUserId === settlement.to_user_id
  // A memo is a note between payer and payee (and whoever runs the trip), not a group announcement.
  const memo = involvesViewer || canManage ? settlement.notes : null
  const waiting = !pending ? null : currentUserId === settlement.to_user_id ? 'Waiting for you to confirm' : `Waiting for ${nameOf(settlement.to_user_id)} to confirm`

  return (
    <Row
      leading={<Icon name="swap" label="Payment" />}
      title={`${nameOf(settlement.from_user_id)} paid ${currentUserId === settlement.to_user_id ? 'you' : nameOf(settlement.to_user_id)}`}
      meta={[waiting ?? 'Payment', pending && 'not in the balances yet', memo].filter(Boolean).join(' · ')}
      trailing={formatMoney(settlement.amount, settlement.currency || baseCurrency)}
    />
  )
}
