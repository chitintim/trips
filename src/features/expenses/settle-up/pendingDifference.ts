import { balanceEpsilonMajor } from './settleUpLogic'
import { formatMoney } from '../lib/formatMoney'
import { countWord } from '../../../lib/todos/copy'

/**
 * A waiting payment that is not what Settle up would ask for now, said to somebody who is neither paying nor being paid (the organiser). It does NOT
 * mean anything changed: a payment in part is different too. `suggested` leaves this payment out (computePendingMismatches). The receiver's own words
 * are on their card (confirmPayments), and the sender reads it at the top of the page (141 M27).
 */
export function pendingDifference(p: { payerName: string; receiverName: string; paid: number; suggested: number; currency: string;
  /** The payment is one of several that look the same (`counted` of them count; `received`: confirmed already): said of the group, once (triage A5). */
  group?: { count: number; counted: number; received: boolean } }): { text: string; partOnly: boolean } {
  const money = (v: number) => formatMoney(v, p.currency)
  const owed = `${p.payerName} owed ${p.receiverName} ${money(p.suggested)}`
  if (p.suggested < balanceEpsilonMajor(p.currency)) {
    return { text: `Settle up wasn't expecting a payment from ${p.payerName} to ${p.receiverName}. Worth asking them before anyone confirms ${p.group ? 'one' : 'it'}.`, partOnly: false }
  }
  if (p.group) {
    const { count, counted } = p.group
    const one = `Only ${counted === 1 ? 'one' : countWord(counted)} of these ${countWord(count)} ${money(p.paid)} payments ${counted === 1 ? 'is' : 'are'} counted`
    // with one received, what is asked for now already takes it off
    if (p.group.received) return { text: `${one}, and ${p.payerName} still owes ${p.receiverName} ${money(p.suggested)}.`, partOnly: true }
    if (p.suggested > p.paid) return { text: `${owed}. ${one}, so ${money(p.suggested - p.paid)} is left.`, partOnly: true }
    if (p.suggested === p.paid) return { text: `${owed}. ${one}, and it covers that.`, partOnly: true }
    return { text: `${owed}. ${one}, and that is ${money(p.paid - p.suggested)} more than needed.`, partOnly: false }
  }
  if (p.suggested > p.paid) return { text: `${owed}. This is part of it, and ${money(p.suggested - p.paid)} is left.`, partOnly: true }
  return { text: `${owed}, so this is ${money(p.paid - p.suggested)} more than needed.`, partOnly: false }
}
