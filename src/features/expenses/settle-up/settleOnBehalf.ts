import type { Settlement } from '../../../lib/queries/useSettlements'
import { paymentPowers } from './paymentPowers'
import type { PayGate } from '../../../lib/money/payGate'
import type { ActivityFeedEntry } from '../../../lib/queries/useActivityFeed'

/**
 * Pure rules for "Settle on their behalf": organisers and site admins closing
 * out payments that the parties never came back to record. Nothing here talks
 * to the server; the database decides (guard_settlement_party_update).
 * Nobody confirms a payment they are the payer of (ruling 182).
 */

export const ON_BEHALF_VERB = 'settlement_recorded_on_behalf'

export type OnBehalfKind = 'record_paid' | 'record_paid_and_received' | 'confirm_received'

export interface OnBehalfAction {
  kind: OnBehalfKind
  /** The status the row moves to. */
  to: 'marked_paid' | 'confirmed'
  label: string
}

export interface ViewerRoles {
  organiser: boolean
  siteAdmin: boolean
}

export interface OnBehalfContext extends ViewerRoles {
  archived?: boolean
  viewerId: string | undefined
  /** Receiver's display name, for the "Confirm received on <name>'s behalf" label. */
  receiverName: string
}

/**
 * Which on-behalf actions the "..." menu offers on one payment row (who may: paymentPowers).
 * - nothing at all for the payer: they have their own Mark paid button, and may
 *   not confirm their own payment.
 * - suggested: "Record as paid" and "Record as paid and received".
 * - marked_paid: "Confirm received on <receiver>'s behalf" (skipped for the
 *   receiver, who has their own Confirm received button).
 * - confirmed or anything else: nothing.
 */
export function onBehalfActions(s: Pick<Settlement, 'status' | 'from_user_id' | 'to_user_id'>, ctx: OnBehalfContext): OnBehalfAction[] {
  const may = paymentPowers({ payer: s.from_user_id === ctx.viewerId, receiver: s.to_user_id === ctx.viewerId, organiser: ctx.organiser, siteAdmin: ctx.siteAdmin }, s, { archived: ctx.archived })
  if (may.recordForPayer) {
    return [
      { kind: 'record_paid', to: 'marked_paid', label: 'Record as paid' },
      { kind: 'record_paid_and_received', to: 'confirmed', label: 'Record as paid and received' },
    ]
  }
  return may.confirmForReceiver ? [{ kind: 'confirm_received', to: 'confirmed', label: `Confirm received on ${ctx.receiverName}'s behalf` }] : []
}

export interface SettleAllRow {
  id: string
  fromUserId: string
  toUserId: string
  fromName: string
  toName: string
  amount: number
  currency: string
  status: 'suggested' | 'marked_paid'
  /** The receiver has said it hasn't arrived. */
  disputed: boolean
}

export interface SettleAllList {
  rows: SettleAllRow[]
  count: number
  /** The viewer's own unfinished payments, left out: somebody else has to confirm those. */
  own: number
  /** Who each of those is to. */
  ownTo: string[]
  /** Others' payments the receiver says haven't arrived: listed apart and never recorded from here. */
  disputed: SettleAllRow[]
  /** Unfinished payments left out because the pay gate does not ask their payer for them now (held, on hold, or not asked for). */
  notAsked: number
  /** One entry per currency (a trip's payments are normally all in the base currency). */
  totals: Array<{ currency: string; amount: number }>
}

/**
 * May "Mark everything as settled" record this unfinished payment? Never one the receiver says hasn't arrived. Otherwise the pay gate's answer for its payer: nothing of somebody held or on hold, and a payment
 * still to be made only where it is one of the rows they are asked to pay.
 */
export function settleAllMayRecord(s: Pick<Settlement, 'id' | 'status' | 'from_user_id' | 'receipt_disputed_at'>, gateOf: (userId: string) => PayGate): boolean {
  if (s.receipt_disputed_at) return false
  const gate = gateOf(s.from_user_id)
  if (gate.kind === 'held' || gate.kind === 'onHold') return false
  return s.status === 'marked_paid' || (gate.kind === 'pay' && gate.rows.some((r) => r.listedId === s.id))
}

/**
 * Every unfinished payment (suggested or marked paid) that may be recorded (`settleAllMayRecord`), oldest first, with the count and total per currency.
 * Not the viewer's own (`viewerId` is their payer): what is left out is counted. The action records these rows and no others. Only somebody who manages the
 * trip is offered the list, and the database takes each of these from them (`paymentPowers`: a site admin as an organiser, also where the payment is to them).
 */
export function buildSettleAllList(settlements: Settlement[], nameOf: (userId: string) => string, baseCurrency: string, gateOf: (userId: string) => PayGate, viewerId?: string): SettleAllList {
  const open = settlements.filter((s) => s.status === 'suggested' || s.status === 'marked_paid')
  const others = open.filter((s) => s.from_user_id !== viewerId)
  const rowOf = (s: Settlement): SettleAllRow => ({
    id: s.id,
    fromUserId: s.from_user_id,
    toUserId: s.to_user_id,
    fromName: nameOf(s.from_user_id),
    toName: nameOf(s.to_user_id),
    amount: s.amount,
    currency: s.currency ?? baseCurrency,
    status: s.status as 'suggested' | 'marked_paid',
    disputed: !!s.receipt_disputed_at,
  })
  const oldestFirst = (list: Settlement[]) => [...list].sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? '') || a.id.localeCompare(b.id)).map(rowOf)
  const rows = oldestFirst(others.filter((s) => settleAllMayRecord(s, gateOf)))
  const disputed = oldestFirst(others.filter((s) => !!s.receipt_disputed_at))
  const byCurrency = new Map<string, number>()
  for (const r of rows) byCurrency.set(r.currency, Math.round(((byCurrency.get(r.currency) ?? 0) + r.amount) * 100) / 100)
  return { rows, count: rows.length, own: open.length - others.length, ownTo: open.filter((s) => s.from_user_id === viewerId).map((s) => s.to_user_id), disputed, notAsked: others.length - rows.length - disputed.length, totals: Array.from(byCurrency, ([currency, amount]) => ({ currency, amount })) }
}

export const SKIPPED = {
  gone: 'It has been removed.',
  recorded: 'It was already recorded.',
  changed: 'It changed after you saw the list.',
  notAsked: "It isn't being asked for any more.",
} as const

/** Why a row the person was shown is not recorded after all, against the payments as they are now; null when it is still what they saw and may be recorded. */
export function settleAllSkipReason(shown: SettleAllRow, now: Settlement | undefined, gateOf: (userId: string) => PayGate, baseCurrency: string): string | null {
  if (!now) return SKIPPED.gone
  if (now.status === 'confirmed') return SKIPPED.recorded
  if (now.status !== shown.status || now.amount !== shown.amount || (now.currency ?? baseCurrency) !== shown.currency || now.from_user_id !== shown.fromUserId || now.to_user_id !== shown.toUserId || !!now.receipt_disputed_at !== shown.disputed) return SKIPPED.changed
  return settleAllMayRecord(now, gateOf) ? null : SKIPPED.notAsked
}

/** "Mark everything as settled…" is for a frozen trip, for people who can manage it, when something is unfinished and no duplicate is unresolved. */
export function canOfferSettleAll(opts: { canManageTrip: boolean; isFrozen: boolean; unfinishedCount: number }): boolean {
  return opts.canManageTrip && opts.isFrozen && opts.unfinishedCount > 0
}

export function settleAllConfirmLabel(count: number): string {
  return `Mark ${count} ${count === 1 ? 'payment' : 'payments'} as settled`
}

/** Above the payments left out because their receiver says they haven't arrived. */
export const settleAllDisputedLine = (count: number) =>
  count === 1
    ? 'Not recorded, because it was marked as not arrived. Check with the person it was for.'
    : 'Not recorded, because they were marked as not arrived. Check with the people they were for.'

/** Said where listed payments are left out because their payer is not asked for them now. */
export const settleAllNotAskedLine = (count: number) =>
  count === 1
    ? "1 payment is left out: the app is not asking for it now. See that person's balance."
    : `${count} payments are left out: the app is not asking for them now. See those people's balances.`

/**
 * Said where payments of the viewer's own are left out of "Mark everything as settled". `anotherOrganiser`: there is one who is neither side of them.
 * `receiverGone`: somebody they are to has left the trip or deleted their account, so is not said to confirm anything.
 */
export const settleAllOwnLine = (own: number, anotherOrganiser: boolean, receiverGone = false) => {
  const one = own === 1
  const left = `${one ? 'Your own payment is' : `Your own ${own} payments are`} left out.`
  if (receiverGone) {
    if (anotherOrganiser) return `${left} Another organiser can confirm ${one ? 'it' : 'them'}.`
    return one ? `${left} There is no other organiser to confirm it.` : `${left} You can't confirm your own payments.`
  }
  const other = anotherOrganiser ? ', or another organiser' : ''
  return `${left} ${one ? 'The person you pay confirms it' : 'The people you pay confirm them'}${other}.`
}

/** Who besides the receiver can confirm a payment, or could be given the power to. */
export type OtherConfirmer =
  /** An organiser who is neither side of it. */
  | 'organiser'
  /** Somebody on the trip, neither side, who could be made an organiser. */
  | 'could-be-made'
  /** Nobody else is on the trip to be asked, or nobody gets the control (an archived trip). */
  | 'none'

/**
 * Under a payment of their own, to somebody who could confirm other people's. It never offers a step that cannot be taken. `receiverCanConfirm` is false
 * for a receiver who has left the trip or deleted their account: the database refuses them, so they are not named.
 */
export const ownPaymentLine = (receiverName: string, other: OtherConfirmer, receiverCanConfirm = true) => {
  const no = "You can't confirm your own payment."
  if (!receiverCanConfirm) {
    if (other === 'organiser') return `${no} Another organiser can.`
    return other === 'could-be-made' ? `${no} Make another person an organiser: that person can confirm it.` : `${no} There is no other organiser to confirm it.`
  }
  if (other === 'organiser') return `${no} ${receiverName} or another organiser can.`
  return other === 'could-be-made' ? `${no} ${receiverName} can. If ${receiverName} can't, make another person an organiser: that person can confirm it.` : `${no} ${receiverName} can.`
}

export const SETTLE_ALL_WARNING =
  "Only do this if these have really been paid. It records each as paid and received on their behalf, and it's logged under your name."

export const STATUS_PHRASE: Record<SettleAllRow['status'], string> = { suggested: 'not yet paid', marked_paid: 'sent, not confirmed yet' }

/** True when there is at least one payment and every one is confirmed. */
export function isEverythingSettled(settlements: Pick<Settlement, 'status'>[]): boolean {
  return settlements.length > 0 && settlements.every((s) => s.status === 'confirmed')
}

export interface OnBehalfRecord {
  actorId: string | null
  at: string
  fromStatus: string | null
  toStatus: string | null
}

function metaOf(e: ActivityFeedEntry): Record<string, unknown> {
  return e.metadata && typeof e.metadata === 'object' && !Array.isArray(e.metadata) ? (e.metadata as Record<string, unknown>) : {}
}

/** Latest on-behalf activity entry per settlement id (entity.id), from the activity feed. */
export function onBehalfRecordsBySettlement(entries: ActivityFeedEntry[]): Map<string, OnBehalfRecord> {
  const out = new Map<string, OnBehalfRecord>()
  for (const e of entries) {
    if (e.verb !== ON_BEHALF_VERB) continue
    const entity = e.entity && typeof e.entity === 'object' && !Array.isArray(e.entity) ? (e.entity as { id?: unknown }) : null
    const id = typeof entity?.id === 'string' ? entity.id : null
    if (!id) continue
    const at = e.created_at ?? ''
    const prev = out.get(id)
    if (prev && prev.at >= at) continue
    const m = metaOf(e)
    out.set(id, {
      actorId: e.actor ?? null,
      at,
      fromStatus: typeof m.from_status === 'string' ? m.from_status : null,
      toStatus: typeof m.to_status === 'string' ? m.to_status : null,
    })
  }
  return out
}

/**
 * The "recorded by ..." line for a row, or null. Only shown while the row is
 * still in the state the organiser put it in (if the receiver later confirmed
 * it themselves, the row speaks for itself).
 */
export function onBehalfLabel(
  row: Pick<Settlement, 'status' | 'to_user_id'>,
  record: OnBehalfRecord | undefined,
  actorName: string,
  receiverName: string,
  formatDate: (iso: string) => string
): string | null {
  if (!record || !record.toStatus || record.toStatus !== row.status) return null
  const when = record.at ? ` on ${formatDate(record.at)}` : ''
  if (record.toStatus === 'confirmed') {
    return record.fromStatus === 'marked_paid'
      ? `Receipt confirmed on ${receiverName}'s behalf by ${actorName}${when}.`
      : `Recorded as paid and received by ${actorName}${when}, not by the people involved.`
  }
  return `Recorded as paid by ${actorName}${when}, not by the payer.`
}

/** Result of settling a list one by one: successes stay; failures, and rows left because they were no longer what was shown, are listed per row. */
export interface BatchOutcome {
  done: string[]
  failed: Array<{ id: string; message: string }>
  skipped: Array<{ row: SettleAllRow; reason: string }>
}

const payments = (n: number) => `${n} ${n === 1 ? 'payment' : 'payments'}`

/** The result: what was done, and how many were not. The list, left open, says which and why. `leftOut`: what it never offered. */
export function summariseBatch(
  outcome: BatchOutcome,
  leftOut: { own: number; notAsked: number; disputed?: ReadonlyArray<unknown> } = { own: 0, notAsked: 0 }
): { tone: 'success' | 'warning' | 'error'; message: string; description?: string; notRecorded: number } {
  const d = outcome.done.length
  const notRecorded = outcome.failed.length + outcome.skipped.length + leftOut.own + leftOut.notAsked + (leftOut.disputed?.length ?? 0)
  return {
    tone: outcome.failed.length > 0 && d === 0 ? 'error' : notRecorded > 0 ? 'warning' : 'success',
    message: d > 0 ? `${payments(d)} marked as settled` : 'Nothing was recorded',
    ...(notRecorded > 0 ? { description: `${notRecorded} not recorded: see the list.` } : {}),
    notRecorded,
  }
}
