import { balanceEpsilonMajor, computeRemainingSuggestions } from './settleUpLogic'
import { formatMoney } from '../lib/formatMoney'
import { countWord } from '../../../lib/todos/copy'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { positions, type PositionInput } from '../../../lib/money/position'

/**
 * What stands between a payer and one payee, by the position rule. `owed`: what the payer owes in all with none of their unconfirmed payments;
 * `sent`: how much of those payments is counted; so what is left is `owed - sent`, their position. `toOne`: all of it is between these two.
 * `pair`: what would be listed from the one to the other with nothing of theirs sent.
 */
export interface PendingStand {
  owed: number
  sent: number
  pair: number
  toOne: boolean
}

export function pendingStand(input: PositionInput, from: string, to: string): PendingStand {
  const waiting = input.settlements.filter((s) => s.from_user_id === from && s.status === 'marked_paid')
  const without = { ...input, settlements: input.settlements.filter((s) => !waiting.includes(s)) }
  const major = (minor: number) => fromMinorUnits(minor, input.baseCurrency)
  const before = positions(without).get(from) ?? 0
  const people = [...positions(without).keys()].map((userId) => ({ userId, name: userId }))
  const rows = computeRemainingSuggestions(input.expenses, without.settlements, people, input.baseCurrency, true, input.carryovers ?? []).filter((t) => t.from === from)
  return {
    owed: major(Math.max(0, -before)),
    sent: major((positions(input).get(from) ?? 0) - before),
    pair: major(rows.filter((t) => t.to === to).reduce((sum, t) => sum + toMinorUnits(t.amount, input.baseCurrency), 0)),
    toOne: rows.every((t) => t.to === to) && waiting.every((s) => s.to_user_id === to),
  }
}

/**
 * A waiting payment that is not what Settle up would ask for now, said to somebody who is neither paying nor being paid (the organiser). It does NOT
 * mean anything changed: a payment in part is different too. `suggested` leaves this payment out (computePendingMismatches). The receiver's own words
 * are on their card (confirmPayments), and the sender reads it at the top of the page (141 M27).
 */
export function pendingDifference(p: { payerName: string; receiverName: string; paid: number; suggested: number; currency: string;
  /** The payment is one of several that look the same (`counted` of them count; `received`: confirmed already): said of the group, once (triage A5). */
  group?: { count: number; counted: number; received: boolean };
  /** Everything counted between them (`pendingStand`). Without it this payment (or its group) is all there is. */
  stand?: PendingStand }): { text: string; partOnly: boolean } {
  const money = (v: number) => formatMoney(v, p.currency)
  const nothing = balanceEpsilonMajor(p.currency)
  const minor = (v: number) => toMinorUnits(v, p.currency)
  // what this payment, or the one of its group that counts, adds to the sums while nothing else is waiting
  const alone = p.group?.received ? 0 : p.paid
  const stand = p.stand ?? { owed: p.suggested, sent: alone, pair: p.suggested, toOne: true }
  if (p.suggested < nothing || stand.owed < nothing) {
    return { text: `Settle up wasn't expecting a payment from ${p.payerName} to ${p.receiverName}. Worth asking them before anyone confirms ${p.group ? 'one' : 'it'}.`, partOnly: false }
  }
  const owed = stand.toOne ? `${p.payerName} owed ${p.receiverName} ${money(stand.owed)}` : `${p.payerName} owed ${money(stand.owed)} in all`
  const left = fromMinorUnits(minor(stand.owed) - minor(stand.sent), p.currency)
  const one = p.group
    ? `Only ${p.group.counted === 1 ? 'one' : countWord(p.group.counted)} of these ${countWord(p.group.count)} ${money(p.paid)} payments ${p.group.counted === 1 ? 'is' : 'are'} counted`
    : null
  // more is counted than this payment and its group: the whole of it is said, or the sum would not come out
  if (minor(stand.sent) !== minor(alone)) {
    const end = left > 0 ? `${money(left)} is left` : left < 0 ? `${money(-left)} would go back` : 'that covers it'
    return { text: `${owed}. ${one ? `${one}. ` : ''}With ${money(stand.sent)} sent in all, ${end}.`, partOnly: left >= 0 }
  }
  if (one) {
    // with one received, what is asked for now already takes it off
    if (p.group!.received) return { text: stand.toOne ? `${one}, and ${p.payerName} still owes ${p.receiverName} ${money(stand.owed)}.` : `${one}, and ${p.payerName} still owes ${money(stand.owed)} in all.`, partOnly: true }
    if (left > 0) return { text: `${owed}. ${one}, so ${money(left)} is left.`, partOnly: true }
    if (left === 0) return { text: `${owed}. ${one}, and it covers that.`, partOnly: true }
    return { text: `${owed}. ${one}, and that is ${money(-left)} more than needed.`, partOnly: false }
  }
  if (left > 0) return { text: `${owed}. This is part of it, and ${money(left)} is left.`, partOnly: true }
  return { text: `${owed}, so this is ${money(-left)} more than needed.`, partOnly: false }
}
