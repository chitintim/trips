// (f) Payment reminders: a suggested payment more than 3 days old chases the payer; a payment marked paid more than 3 days ago and not confirmed chases
// the person who should have received it.
//
// A SUGGESTED payment only exists to be paid once balances are frozen. After an unfreeze the old suggestions stay in the table but the app no longer
// shows them (the amounts may be out of date), so they are never chased unless the trip is frozen again (NOTIFY-03). A marked-paid payment is a fact
// somebody reported, so the receiver is still asked to confirm it.
import { isSentRow } from './send.ts'
import { confirmPaymentDescription, lookAlikePaymentDescription, payDescription } from './chaseCopy.ts'
import { findDuplicatePayments, receivedListed, receivedUnlisted } from '../_shared/money/position.ts'
import { countingSentence, notListedSentence } from '../_shared/money/positionWords.ts'
import { toMinorUnits } from '../_shared/money/minorUnits.ts'
import { fetchSnapshotData, snapshotHeld, snapshotOnHold, type SnapshotData } from '../_shared/todos/snapshot.ts'
import { DEEP_LINKS, emailLink } from './chaseEngine.ts'
import { makeItem, type CollectCtx } from './collectChase.ts'
import { firstNameOf, readInWithFallback, readWithFallback } from './loaders.ts'
import { PAID_NOTICE_KIND, paidNoticeSentToday, type PaidNoticeRow, REASK_NOTICE_KIND } from './paymentNoticeToday.ts'
import { chaseScopes } from './chaseScope.ts'
import { settlementChase } from './settlementChase.ts'
import type { ChaseItem } from './types.ts'

export const STALE_PAYMENT_DAYS = 3
/** A payment email that went to someone in the last 20 hours counts as "today" for not nudging them about the same payment again. */
export const PAYMENT_NOTICE_QUIET_HOURS = 20

interface SettlementRow {
  id: string
  from_user_id: string
  to_user_id: string
  amount: number
  currency: string | null
  status: string
  created_at: string
  receipt_disputed_at?: string | null
}

export async function collectSettlements({ db, now, appBaseUrl, trip }: CollectCtx): Promise<ChaseItem[]> {
  if (!chaseScopes(trip, now).money) return []
  const frozen = trip.settlement_snapshot != null
  const cutoff = new Date(now.getTime() - STALE_PAYMENT_DAYS * 24 * 3600_000).toISOString()
  const base = 'id, from_user_id, to_user_id, amount, currency, status, created_at'
  const rows = await readWithFallback<SettlementRow>(db, 'settlements', `${base}, receipt_disputed_at`, base, (q) =>
    q.eq('trip_id', trip.id).in('status', ['suggested', 'marked_paid']).lt('created_at', cutoff).order('id'))
  // Not-frozen trips: stale suggestions are not chased (the app does not show them either).
  const settlements = rows.filter((s) => s.status !== 'suggested' || frozen)
  if (settlements.length === 0) return []

  const nameIds = [...new Set(settlements.flatMap((s) => [s.from_user_id, s.to_user_id]))]
  const people = await readInWithFallback<{ id: string; first_name: string | null; full_name: string | null }>(db, 'users', 'id, first_name, full_name', null, 'id', nameIds)
  const nameById = new Map(people.map((u) => [u.id, firstNameOf(u)]))

  const markedPaidIds = settlements.filter((s) => s.status === 'marked_paid').map((s) => s.id)
  let notices: PaidNoticeRow[] = []
  if (markedPaidIds.length > 0) {
    const since = new Date(now.getTime() - PAYMENT_NOTICE_QUIET_HOURS * 3600_000).toISOString()
    const found = await readInWithFallback<PaidNoticeRow & { status?: string | null; channel?: string | null }>(
      db, 'notifications', 'entity_id, user_id, sent_at, status, channel', null, 'entity_id', markedPaidIds,
      (q) => q.in('kind', [PAID_NOTICE_KIND, REASK_NOTICE_KIND]).gte('sent_at', since), 'entity_id')
    notices = found.filter((n) => isSentRow(n))
  }
  const noticeSince = new Date(now.getTime() - PAYMENT_NOTICE_QUIET_HOURS * 3600_000).toISOString()

  // Payments that look like the same one are one question, as in the app: one line for the oldest still to answer.
  const recorded = markedPaidIds.length > 0
    ? await readWithFallback<SettlementRow>(db, 'settlements', `${base}, receipt_disputed_at`, base, (q) => q.eq('trip_id', trip.id).in('status', ['marked_paid', 'confirmed']).order('id'))
    : []
  const lookAlikes = new Map<string, { waiting: string[]; count: number }>() // the oldest waiting row -> its group: the waiting rows and how many look the same
  const covered = new Set<string>()
  for (const g of findDuplicatePayments(recorded as unknown as Parameters<typeof findDuplicatePayments>[0], trip.base_currency ?? 'GBP')) {
    const waiting = g.rows.filter((r) => r.status === 'marked_paid' && !r.receipt_disputed_at).map((r) => r.id)
    if (waiting.length < 2) continue
    lookAlikes.set(waiting[0]!, { waiting, count: g.rows.length })
    for (const id of waiting.slice(1)) covered.add(id)
  }

  // Nobody is chased to pay who owes only because of money not yet confirmed (the rule Settle up offers by). Where that cannot be read, nobody is.
  let held: Set<string> | null = new Set()
  // and where money was sent to them that is not yet confirmed, their reminder says whether the listed amounts count it or it came after the list
  let waitingRows: SettlementRow[] = []
  let money: SnapshotData | null = null
  if (settlements.some((s) => s.status === 'suggested')) {
    const data = await fetchSnapshotData(db, trip.id)
    held = data ? snapshotHeld(data) : null
    money = data
    waitingRows = (data?.settlements ?? []) as unknown as SettlementRow[]
  }

  const out: ChaseItem[] = []
  for (const s of settlements) {
    if (covered.has(s.id)) continue
    const chase = settlementChase(s)
    if (!chase) continue // confirmed, or the receiver already said "it hasn't arrived": nobody is chased
    const currency = s.currency ?? trip.base_currency ?? 'GBP'
    if (chase.kind === 'unpaid_settlement') {
      if (!held || held.has(chase.userId)) continue
      // Money sent to them before the list was made is in the listed amounts and said to be counted; money sent after it is said not to be listed.
      // Either is said once in their email.
      const base = trip.base_currency ?? 'GBP'
      const waiting = (r: SettlementRow) => ({ personId: r.from_user_id, name: nameById.get(r.from_user_id) ?? 'someone', minor: toMinorUnits(Number(r.amount), base) })
      const inList = receivedListed(waitingRows, chase.userId, base)
      const later = receivedUnlisted(waitingRows, chase.userId, base)
      const footnote = [...(inList.length > 0 ? [countingSentence(inList.map(waiting), base)] : []), ...(later.length > 0 ? [notListedSentence(later.map(waiting), base, !(money && snapshotOnHold(money, chase.userId)))] : [])].join(' ')
      const item = makeItem(trip, chase.userId, 'unpaid_settlement', 'settlement', s.id, payDescription(trip.name, s.amount, currency, nameById.get(s.to_user_id)), emailLink(appBaseUrl, trip.id, DEEP_LINKS.payment(s.id)), {
        title: `Pay ${nameById.get(s.to_user_id) ?? 'your share'} to settle up`,
      })
      if (footnote) item.footnote = footnote
      out.push(item)
    } else {
      const group = lookAlikes.get(s.id)
      if ((group?.waiting ?? [s.id]).some((id) => paidNoticeSentToday(notices, id, s.to_user_id, noticeSince))) continue
      out.push(makeItem(trip, chase.userId, 'unconfirmed_settlement', 'settlement', s.id, group ? lookAlikePaymentDescription(trip.name, s.amount, currency, nameById.get(s.from_user_id), group.count) : confirmPaymentDescription(trip.name, s.amount, currency, nameById.get(s.from_user_id)), emailLink(appBaseUrl, trip.id, DEEP_LINKS.payment(s.id)), {
        title: `Confirm ${nameById.get(s.from_user_id) ?? 'the'} payment`,
      }))
    }
  }
  return out
}
