/**
 * One payment row on Settle up, read as a sentence: who, "pays you", how much. Everything that belongs to it sits under it: pay buttons,
 * what happened, "It hasn't arrived". The `confirm` variant is the card for a payment waiting for the viewer's "Confirm received".
 */
import { pendingDifference, type PendingStand } from '../pendingDifference'
import type { ReceiverWords } from '../confirmPayments'
import { ConfirmBody } from './ConfirmBody'
import type { ReactNode } from 'react'
import { Badge, Banner, Button, Row, UserAvatar } from '../../../../components/ui'
import { deviceZone, formatDateTime, formatInstantDay } from '../../../../lib/time'
import { toMinorUnits } from '../../../../lib/money/minorUnits'
import { isBeingSaved, isRecordedByHand } from '../../../../lib/queries/useRecordPayment'
import type { Settlement } from '../../../../lib/queries/useSettlements'
import type { ParticipantWithUser } from '../../../../lib/queries/useTrip'
import type { ActivityFeedEntry } from '../../../../lib/queries/useActivityFeed'
import { formatMoney } from '../../lib/formatMoney'
import { onBehalfActions, onBehalfLabel, ownPaymentLine, type OnBehalfAction, type OnBehalfRecord, type OtherConfirmer, type ViewerRoles } from '../settleOnBehalf'
import { paymentPowers } from '../paymentPowers'
import { paymentNoticeLines, type PaymentNoticeInfo } from '../paymentNoticeStatus'
import { archivedDisputeView, disputeView, reAsksUsed } from '../paymentDispute'
import type { Blocked } from '../../../../components/ui/blocked'
import { OnBehalfMenu } from '../OnBehalfMenu'
import { DisputeActions } from '../DisputeActions'
import { RemoveRecordedPaymentButton } from '../RemoveRecordedPaymentButton'
import { confirmedRemovalLine } from '../recordPaymentLogic'
import { paymentSentence } from './paymentSentence'
import { DoubledPayment } from './DoubledPayment'
import { StickyPayee } from './StickyPayee'
import { PayButton } from '../pay/PayButton'
import { holdWords } from '../../../../lib/money/positionWords'
import type { PayGate, PayPermit } from '../../../../lib/money/payGate'

/** Audit finding #8: the status badge used to render the raw database value. */
const STATUS_LABELS: Record<string, string> = { suggested: 'To pay', marked_paid: 'Not confirmed yet', confirmed: 'Received' }

export interface PaymentContext {
  tripId: string
  baseCurrency: string
  viewerId: string | undefined
  canManageTrip: boolean
  /** The viewer's own roles, for what is offered on a payment (paymentPowers). */
  roles: ViewerRoles
  /** Who besides the receiver can confirm a payment between these two. */
  otherConfirmer: (from: string, to: string) => OtherConfirmer
  /** On the trip and with an account: the database takes nothing from anybody else. */
  canAct: (userId: string) => boolean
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
  /** Everything counted between a payer and a payee (`pendingStand`). */
  standOf: (from: string, to: string) => PendingStand
  /** What a payment waiting for the viewer means if it arrived and if it did not. */
  receiverWordsOf: (s: Settlement) => ReceiverWords | null
  /** Said where "Send a reminder" would be, or null to offer the button: while something between us is uncertain nobody is chased (141, P36, P37). */
  holdReminder: (fromId: string) => { line: string | null } | null
  firstName: (userId: string) => string
  /** What this person may be asked to pay right now (`payGate`). */
  gateOf: (userId: string) => PayGate
  /** A sent payment that is one of several looking the same; `speaks` on the one row that says what that leaves. Null for any other. */
  alikeOf?: (settlementId: string) => { count: number; counted: number; received: boolean; speaks: boolean } | null
  behalfBusy: boolean
  onBehalf: (s: Settlement, action: OnBehalfAction) => void
  onMarkPaid: (settlementId: string) => void
  onConfirm: (s: Settlement) => void
  onRemind: (s: Settlement, permit: PayPermit) => void
  /** Why a reminder cannot be written yet. */
  remindBlocked?: Blocked | null
  /** `permit`: the pay buttons; null for the saved details alone. */
  payPanel: (toUserId: string, amountMinor: number, currency: string, settlementId: string | null, permit: PayPermit | null) => ReactNode
}

/** Who the line under the viewer's own payment names besides the receiver. On an archived trip nobody is told to make another organiser. */
function ownLineWho(c: PaymentContext, from: string, to: string): OtherConfirmer {
  const who = c.otherConfirmer(from, to)
  return c.archived && who === 'could-be-made' ? 'none' : who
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
  // shown before the database has answered: there is nothing to act on yet
  const saving = isBeingSaved(s)
  const behalfActions = saving ? [] : onBehalfActions(s, { ...c.roles, archived: c.archived, viewerId: c.viewerId, receiverName: toName })
  const may = paymentPowers({ payer: fromMe, receiver: toMe, ...c.roles }, { status: s.status, byHand: isRecordedByHand(s) }, { archived: c.archived, moneyLocked: c.moneyLocked })
  const organiserOrAdmin = c.roles.organiser || c.roles.siteAdmin
  const rec = c.onBehalfRecords.get(s.id)
  const behalfLabel = onBehalfLabel(s, rec, rec?.actorId ? (c.nameById[rec.actorId] ?? 'an organiser') : 'an organiser', toName, day)
  const dView = disputeView(
    s,
    { viewerId: c.viewerId, canManageTrip: c.canManageTrip },
    { supported: c.disputeOn, reAsksUsed: reAsksUsed(c.activityEntries, s, c.managerIds), payerName: fromName, receiverName: toName, mayTakeBack: may.takeBack }
  )
  const noticeLines = paymentNoticeLines(s, c.noticeInfo.get(s.id), { viewerId: c.viewerId, canManageTrip: c.canManageTrip }, toName, day)

  const gate = c.gateOf(s.from_user_id)
  const held = s.status === 'suggested' && !c.archived && gate.kind === 'onHold'
  /** The gate's "yes" for this listed payment: without it nothing here asks for it. */
  const permit = s.status === 'suggested' && !c.archived && !c.settleOff && gate.kind === 'pay' ? gate : null

  // Bug #14: a bare status told nobody whose turn it was. One caption per status and viewer.
  let caption: string | null = null
  if (s.status === 'suggested') {
    caption = !permit ? null : fromMe ? "Tap Mark paid once you've sent it." : toMe ? `Waiting for ${fromName} to pay.` : null
  } else if (s.status === 'marked_paid') {
    const via = s.payment_method ? ` via ${s.payment_method}` : ''
    caption = fromMe
      ? `You said you sent this on ${paidDate}${via}. ${c.firstName(s.to_user_id)} hasn't confirmed it yet.`
      : toMe
        ? `Sent on ${paidDate}${via}.`
        : null
  }

  const alike = c.alikeOf?.(s.id) ?? null
  const difference =
    // (a payment in another currency is in none of the sums, so there is no sum to say about it)
    s.status === 'marked_paid' && currency === c.baseCurrency && mismatchAmount !== undefined && !fromMe && !toMe && (!alike || alike.speaks)
      ? pendingDifference({ payerName: c.firstName(s.from_user_id), receiverName: c.firstName(s.to_user_id), paid: s.amount, suggested: mismatchAmount, currency, stand: c.standOf(s.from_user_id, s.to_user_id), ...(alike ? { group: alike } : {}) })
      : null
  const receiver = s.status === 'marked_paid' && toMe && variant === 'confirm' ? c.receiverWordsOf(s) : null
  const reminder = toMe && s.status === 'suggested' ? c.holdReminder(s.from_user_id) : null

  const showNote = !!s.notes && (c.canManageTrip || fromMe || toMe)
  const paidVia = (s.payment_method || s.notes) && s.status !== 'suggested' && !(variant === 'confirm' && !showNote)
  const menu = <OnBehalfMenu paymentLabel={`${fromName} to ${toName}`} actions={behalfActions} disabled={c.behalfBusy} onSelect={(a) => c.onBehalf(s, a)} />
  const person = fromMe ? { id: s.to_user_id, name: toName } : { id: s.from_user_id, name: fromName }
  const words = paymentSentence(fromName, toName, fromMe, toMe, s.status !== 'suggested', s.status === 'confirmed')

  const details = (
    <>
      {paidVia && (
        <p className="text-meta text-[var(--text-muted)]">
          {s.status === 'confirmed' ? 'Paid' : 'Sent'}{s.payment_method ? ` ${s.status === 'confirmed' ? 'via' : 'by'} ${s.payment_method}` : ''} on {paidDate}
          {showNote ? ` — "${s.notes}"` : ''}
        </p>
      )}
      {behalfLabel ? <p className="text-meta text-[var(--text-muted)]">{behalfLabel}</p> : caption && <p className="text-meta text-[var(--text-muted)]">{caption}</p>}
      {/* Only under a sent payment: there is nothing to confirm before that. */}
      {!saving && fromMe && organiserOrAdmin && s.status === 'marked_paid' && (
        <p className="text-meta text-[var(--text-muted)]">{ownPaymentLine(toName, ownLineWho(c, s.from_user_id, s.to_user_id), c.canAct(s.to_user_id))}</p>
      )}
      <ConfirmBody words={receiver} />
      {variant === 'confirm' && toMe && s.status === 'marked_paid' && (
        <Button write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => c.onConfirm(s)}>
          Confirm received
        </Button>
      )}
      {!saving && <DisputeActions
        tripId={c.tripId}
        settlementId={s.id}
        payerName={fromName}
        receiverName={toName}
        view={c.archived ? archivedDisputeView(dView, isRecordedByHand(s)) : dView}
        recordedOnBehalf={s.status === 'marked_paid' && rec?.toStatus === 'marked_paid'}
        recordedByHand={isRecordedByHand(s)}
        sentByViewer={fromMe}
      />}
      {!saving && may.removeConfirmed && (
        <RemoveRecordedPaymentButton tripId={c.tripId} settlementId={s.id} receiverName={toName} toReceiver={toMe} which={`${amount} to ${toName}${s.created_at ? `, recorded ${formatDateTime(s.created_at, deviceZone())}` : ''}`} />
      )}
      {!saving && isRecordedByHand(s) && s.status === 'confirmed' && !c.moneyLocked && fromMe && !organiserOrAdmin && (
        <p className="text-meta text-[var(--text-muted)]">{confirmedRemovalLine(toName, c.canAct(s.to_user_id), c.otherConfirmer(s.from_user_id, s.to_user_id) === 'organiser')}</p>
      )}
      {noticeLines.map((line) => (
        <p key={line} className="text-meta text-[var(--text-muted)]">
          {line}
        </p>
      ))}
      {difference && <Banner tone={difference.partOnly ? 'neutral' : 'warn'}>{difference.text}</Banner>}
      {held && gate.kind === 'onHold' && <DoubledPayment words={holdWords(gate.hold, s.from_user_id, c.viewerId, c.firstName)} />}
      {permit && fromMe && (
        <PayButton permit={permit} write fullWidth variant={filled ? 'primary' : 'secondary'} onClick={() => c.onMarkPaid(s.id)}>
          Mark paid
        </PayButton>
      )}
      {permit && toMe && !reminder && (
        <Button variant="quiet" blocked={c.remindBlocked} onClick={() => c.onRemind(s, permit)}>
          Send a reminder
        </Button>
      )}
      {permit && reminder?.line && <p className="text-meta text-[var(--text-secondary)]">{reminder.line}</p>}
      {!saving && fromMe && (permit || s.status === 'marked_paid') && c.payPanel(s.to_user_id, toMinorUnits(Number(s.amount), currency), currency, s.id, permit)}
    </>
  )

  if (variant === 'confirm') {
    return (
      <div id={`settlement-${s.id}`} className="space-y-2 p-4">
        <div className="flex items-start gap-3">
          <p className="min-w-0 flex-1 break-words text-body font-semibold text-[var(--text-primary)]">
            {c.firstName(s.from_user_id)} says they sent you <span className="whitespace-nowrap tabular-nums">{amount}</span>
          </p>
          {menu}
        </div>
        {details}
      </div>
    )
  }

  return (
    <div id={`settlement-${s.id}`}>
      <StickyPayee stick={fromMe && s.status === 'suggested' && !held}>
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
      </StickyPayee>
      <div className="space-y-2 px-4 pb-3 empty:hidden">{details}</div>
    </div>
  )
}
