/**
 * One payment row on Settle up, read as a sentence: who, "pays you", how much. Everything that belongs to it sits under it: pay buttons,
 * what happened, "It hasn't arrived". The `confirm` variant is the card for a payment waiting for the viewer's "Confirm received".
 */
import { pendingDifference } from '../pendingDifference'
import type { ReactNode } from 'react'
import { Badge, Banner, Button, Row, UserAvatar } from '../../../../components/ui'
import { deviceZone, formatDateTime, formatInstantDay } from '../../../../lib/time'
import { toMinorUnits } from '../../../../lib/money/minorUnits'
import { isRecordedByHand } from '../../../../lib/queries/useRecordPayment'
import type { Settlement } from '../../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../../lib/queries/useTrip'
import type { ActivityFeedEntry } from '../../../../lib/queries/useActivityFeed'
import { formatMoney } from '../../lib/formatMoney'
import { onBehalfActions, onBehalfLabel, type OnBehalfAction, type OnBehalfRecord } from '../settleOnBehalf'
import { paymentNoticeLines, type PaymentNoticeInfo } from '../paymentNoticeStatus'
import { archivedDisputeView, disputeView, reAsksUsed } from '../paymentDispute'
import { OnBehalfMenu } from '../OnBehalfMenu'
import { DisputeActions } from '../DisputeActions'
import { RemoveRecordedPaymentButton } from '../RemoveRecordedPaymentButton'
import { paymentSentence } from './paymentSentence'
import { DoubledPayment } from './DoubledPayment'

/** Audit finding #8: the status badge used to render the raw database value. */
export const MOVED_ROW = 'Some of this was moved to another trip. Pay that part there, and record only the rest here.'

const STATUS_LABELS: Record<string, string> = { suggested: 'Suggested', marked_paid: 'Waiting to be confirmed', confirmed: 'Received' }

export interface PaymentContext {
  tripId: string
  baseCurrency: string
  viewerId: string | undefined
  canManageTrip: boolean
  archived: boolean
  moneyLocked: boolean
  /** The trip's currency cannot be stored exactly (see settleSupport): no paying. */
  settleOff: boolean
  nameById: Record<string, string>
  avatarOf: (userId: string) => ParticipantWithUser['user'] | undefined
  onBehalfRecords: Map<string, OnBehalfRecord>
  noticeInfo: Map<string, PaymentNoticeInfo>
  activityEntries: ActivityFeedEntry[]
  managerIds: Set<string>
  disputeOn: boolean
  mismatches: Map<string, number>
  /** A suggested payment between these two is held back: one of them has a payment that looks recorded twice. */
  isDoubled: (from: string, to: string) => boolean
  /** Their debt here was brought into another trip: nothing here asks them for money. */
  hasMoved: (debtorId: string) => boolean
  behalfBusy: boolean
  onBehalf: (s: Settlement, action: OnBehalfAction) => void
  onMarkPaid: (settlementId: string) => void
  onConfirm: (s: Settlement) => void
  onRemind: (s: Settlement) => void
  payPanel: (toUserId: string, amountMinor: number, currency: string, settlementId: string | null, canPay: boolean) => ReactNode
}

export function PaymentCard({ s, context: c, variant = 'row', filled }: { s: Settlement; context: PaymentContext; variant?: 'row' | 'confirm'; filled: boolean }) {
  const fromMe = s.from_user_id === c.viewerId
  const toMe = s.to_user_id === c.viewerId
  const fromName = c.nameById[s.from_user_id] ?? 'Someone'
  const toName = c.nameById[s.to_user_id] ?? 'someone'
  const currency = s.currency ?? c.baseCurrency
  const amount = formatMoney(s.amount, currency)
  const day = (iso: string) => formatInstantDay(iso, deviceZone(), { year: true })
  const paidDate = formatInstantDay(s.settled_at, deviceZone(), { year: true })
  const mismatchAmount = c.mismatches.get(s.id)
  const behalfActions = onBehalfActions(s, { canManageTrip: c.canManageTrip, viewerId: c.viewerId, receiverName: toName })
  const rec = c.onBehalfRecords.get(s.id)
  const behalfLabel = onBehalfLabel(s, rec, rec?.actorId ? (c.nameById[rec.actorId] ?? 'an organiser') : 'an organiser', toName, day)
  const dView = disputeView(
    s,
    { viewerId: c.viewerId, canManageTrip: c.canManageTrip },
    { supported: c.disputeOn, reAsksUsed: reAsksUsed(c.activityEntries, s, c.managerIds), payerName: fromName, receiverName: toName }
  )
  const noticeLines = paymentNoticeLines(s, c.noticeInfo.get(s.id), { viewerId: c.viewerId, canManageTrip: c.canManageTrip }, toName, day)

  const doubled = s.status === 'suggested' && !c.archived && c.isDoubled(s.from_user_id, s.to_user_id)
  const moved = s.status === 'suggested' && !c.archived && c.hasMoved(s.from_user_id)
  const held = doubled || moved

  // Bug #14: a bare status told nobody whose turn it was. One caption per status and viewer.
  let caption: string | null = null
  if (s.status === 'suggested') {
    caption = c.archived || held ? null : fromMe ? "Still owed — mark it paid once you've sent the money." : toMe ? `Waiting for ${fromName} to pay.` : null
  } else if (s.status === 'marked_paid') {
    const via = s.payment_method ? ` via ${s.payment_method}` : ''
    caption = fromMe
      ? `You marked this paid on ${paidDate}${via}. ${toName} is asked to confirm it.`
      : toMe
        ? `${fromName} marked this paid on ${paidDate}${via}. Confirm once you've received it.`
        : null
  }

  const difference =
    s.status === 'marked_paid' && mismatchAmount !== undefined
      ? pendingDifference({ payerName: fromName, receiver: toMe ? 'you' : toName, paid: s.amount, suggested: mismatchAmount, currency })
      : null

  const showNote = !!s.notes && (c.canManageTrip || fromMe || toMe)
  const paidVia = (s.payment_method || s.notes) && s.status !== 'suggested' && !(variant === 'confirm' && !showNote)
  const menu = <OnBehalfMenu paymentLabel={`${fromName} to ${toName}`} actions={behalfActions} disabled={c.behalfBusy} onSelect={(a) => c.onBehalf(s, a)} />
  const person = fromMe ? { id: s.to_user_id, name: toName } : { id: s.from_user_id, name: fromName }
  const words = paymentSentence(fromName, toName, fromMe, toMe, s.status !== 'suggested')

  const details = (
    <>
      {paidVia && (
        <p className="text-meta text-[var(--text-muted)]">
          Paid via {s.payment_method ?? 'an unspecified method'} on {paidDate}
          {showNote ? ` — "${s.notes}"` : ''}
        </p>
      )}
      {behalfLabel ? <p className="text-meta text-[var(--text-muted)]">{behalfLabel}</p> : caption && <p className="text-meta text-[var(--text-muted)]">{caption}</p>}
      {variant === 'confirm' && toMe && s.status === 'marked_paid' && (
        <Button write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => c.onConfirm(s)}>
          Confirm received
        </Button>
      )}
      <DisputeActions
        tripId={c.tripId}
        settlementId={s.id}
        payerName={fromName}
        receiverName={toName}
        view={c.archived ? archivedDisputeView(dView, isRecordedByHand(s)) : dView}
        recordedOnBehalf={s.status === 'marked_paid' && rec?.toStatus === 'marked_paid'}
        recordedByHand={isRecordedByHand(s)}
      />
      {isRecordedByHand(s) && s.status === 'confirmed' && !c.moneyLocked && (s.created_by === c.viewerId || c.canManageTrip) && (
        <RemoveRecordedPaymentButton tripId={c.tripId} settlementId={s.id} receiverName={toName} which={`${amount} to ${toName}${s.created_at ? `, recorded ${formatDateTime(s.created_at, deviceZone())}` : ''}`} />
      )}
      {noticeLines.map((line) => (
        <p key={line} className="text-meta text-[var(--text-muted)]">
          {line}
        </p>
      ))}
      {difference && <Banner tone={difference.partOnly ? 'neutral' : 'warn'}>{difference.text}</Banner>}
      {doubled && <DoubledPayment />}
      {moved && <p className="text-meta text-[var(--text-warn)]">{MOVED_ROW}</p>}
      {!held && !c.settleOff && !c.archived && fromMe && s.status === 'suggested' && (
        <Button write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => c.onMarkPaid(s.id)}>
          Mark paid
        </Button>
      )}
      {!held && !c.archived && toMe && s.status === 'suggested' && (
        <Button variant="quiet" onClick={() => c.onRemind(s)}>
          Send a reminder
        </Button>
      )}
      {!held && fromMe && s.status !== 'confirmed' && c.payPanel(s.to_user_id, toMinorUnits(Number(s.amount), currency), currency, s.id, s.status === 'suggested')}
    </>
  )

  if (variant === 'confirm') {
    return (
      <div id={`settlement-${s.id}`} className="space-y-2 p-4">
        <div className="flex items-start gap-3">
          <p className="min-w-0 flex-1 break-words text-body font-semibold text-[var(--text-primary)]">
            {fromName} says they paid you <span className="whitespace-nowrap tabular-nums">{amount}</span>
          </p>
          {menu}
        </div>
        {details}
      </div>
    )
  }

  return (
    <div id={`settlement-${s.id}`}>
      <Row
        leading={<UserAvatar avatarData={c.avatarOf(person.id)} size="sm" alt="" />}
        title={words.who}
        // the badge sits under the words, not beside the amount, so that at 320px a name still has room for its words
        meta={
          s.status === 'suggested' ? (
            words.does
          ) : (
            <>
              <span className="block">{words.does}</span>
              <Badge variant={s.status === 'confirmed' ? 'success' : 'warning'} size="sm" wrap>
                {STATUS_LABELS[s.status] ?? s.status}
              </Badge>
            </>
          )
        }
        trailing={amount}
        action={behalfActions.length > 0 ? menu : undefined}
      />
      <div className="space-y-2 px-4 pb-3 empty:hidden">{details}</div>
    </div>
  )
}
