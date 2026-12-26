/**
 * What the receiver of a waiting payment is told on its card, and which waiting payments are one card because they look the same (review 141 sections
 * 1.4 and 1.6). Words and grouping only: the position comes from lib/money/position, the sentences from lib/money/positionWords.
 */
import { toMinorUnits } from '../../../lib/money/minorUnits'
import { findDuplicatePayments, positions, type DuplicatePaymentGroup, type PositionInput } from '../../../lib/money/position'
import { confirmWords } from '../../../lib/money/positionWords'
import type { Settlement } from '../../../lib/queries/useSettlements'
import { HELD_CONFIRM } from '../lib/heldWords'
import { payGate } from '../../../lib/money/payGate'

export interface ReceiverWords {
  first: string | null
  outcome: string | null
  tone: 'plain' | 'warn'
}

/**
 * The words for a payment waiting for `me`, or null where there is nothing to say: it is not in the figure (another currency), or it is exactly what
 * was owed. `expectedNothing`: Settle up asked nothing of the sender.
 */
export function receiverWords(input: PositionInput & { me: string; payment: Settlement; sender: string; expectedNothing: boolean; canDispute: boolean }): ReceiverWords | null {
  const { me, payment, sender, expectedNothing, canDispute, ...trip } = input
  if ((payment.currency ?? trip.baseCurrency) !== trip.baseCurrency) return null
  const now = positions(trip).get(me) ?? 0
  const paymentMinor = toMinorUnits(payment.amount, trip.baseCurrency)
  // a payment received and waiting comes off what the receiver is owed: without it they stand that much higher
  const words = confirmWords({ sender, currency: trip.baseCurrency, paymentMinor, beforeMinor: now + paymentMinor, nowMinor: now, expectedNothing, canDispute })
  if (!words.first && !words.outcome) return null
  // With another unconfirmed payment waiting, "You already owed" would name money that nobody is asked for.
  if (payGate(trip, me).kind !== 'held') return words
  const outcome = words.outcome && !words.outcome.includes(HELD_CONFIRM) ? `${words.outcome} ${HELD_CONFIRM}` : words.outcome
  return { ...words, first: words.first?.includes('You already owed') ? null : words.first, outcome }
}

/** The look-alike groups that ask `me` something: a payment of the group is waiting for me and I have not said it has not arrived. */
export function lookAlikeCards(settlements: Settlement[], baseCurrency: string, me: string | undefined): DuplicatePaymentGroup[] {
  return findDuplicatePayments(settlements, baseCurrency).filter((g) => g.to === me && g.rows.some((r) => r.status === 'marked_paid' && !r.receipt_disputed_at))
}

export type LookAlikeAnswer = 'all' | 'one' | 'none'

/** The writes one answer asks for, in order, worked out from the rows as they are now: nothing that already stands is written again. */
export function lookAlikeWrites(rows: ReadonlyArray<Settlement>, answer: LookAlikeAnswer, canDispute: boolean): Array<{ id: string; write: 'confirm' | 'dispute' }> {
  const waiting = rows.filter((r) => r.status === 'marked_paid')
  const open = waiting.filter((r) => !r.receipt_disputed_at)
  if (answer === 'all') return waiting.map((r) => ({ id: r.id, write: 'confirm' }))
  const received = rows.some((r) => r.status === 'confirmed')
  // "only one": the earliest is the one that arrived, unless one is received already
  const kept = answer === 'one' && !received ? (open[0] ?? waiting[0]) : undefined
  const rest = canDispute ? open.filter((r) => r !== kept) : []
  return [...(kept ? [{ id: kept.id, write: 'confirm' as const }] : []), ...rest.map((r) => ({ id: r.id, write: 'dispute' as const }))]
}
