import { balanceEpsilonMajor } from './settleUpLogic'
import { formatMoney } from '../lib/formatMoney'

/**
 * A waiting payment that is not what Settle up would ask for now, said to somebody who is neither paying nor being paid (the organiser). It does NOT
 * mean anything changed: a payment in part is different too. `suggested` leaves this payment out (computePendingMismatches). The receiver's own words
 * are on their card (confirmPayments), and the sender reads it at the top of the page (141 M27).
 */
export function pendingDifference(p: { payerName: string; receiverName: string; paid: number; suggested: number; currency: string }): { text: string; partOnly: boolean } {
  const money = (v: number) => formatMoney(v, p.currency)
  const owed = `${p.payerName} owed ${p.receiverName} ${money(p.suggested)}`
  if (p.suggested < balanceEpsilonMajor(p.currency)) {
    return { text: `Settle up wasn't expecting a payment from ${p.payerName} to ${p.receiverName}. Worth asking them before anyone confirms it.`, partOnly: false }
  }
  if (p.suggested > p.paid) return { text: `${owed}. This is part of it, and ${money(p.suggested - p.paid)} is left.`, partOnly: true }
  return { text: `${owed}, so this is ${money(p.paid - p.suggested)} more than needed.`, partOnly: false }
}
