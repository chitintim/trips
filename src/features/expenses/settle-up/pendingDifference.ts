import { balanceEpsilonMajor } from './settleUpLogic'
import { formatMoney } from '../lib/formatMoney'

/**
 * A payment marked as paid that is not what Settle up would ask for now. It does NOT mean anything changed: a payment in part is different too, so the
 * words say what the two amounts are and nothing about why. `suggested` leaves this payment out (computePendingMismatches).
 */
export function pendingDifference(p: { payerName: string; receiver: string; paid: number; suggested: number; currency: string }): { text: string; partOnly: boolean } {
  const money = (v: number) => formatMoney(v, p.currency)
  const would = `Without this payment, ${p.payerName} would pay ${p.receiver}`
  if (p.suggested < balanceEpsilonMajor(p.currency)) {
    return { text: `Without this payment, Settle up would not ask ${p.payerName} to pay ${p.receiver} anything. Check it before it is confirmed.`, partOnly: false }
  }
  if (p.suggested > p.paid) {
    return { text: `${would} ${money(p.suggested)} to settle up. This ${money(p.paid)} is part of that, so ${money(p.suggested - p.paid)} would be left.`, partOnly: true }
  }
  return { text: `${would} only ${money(p.suggested)} to settle up, ${money(p.paid - p.suggested)} less than this payment. Check the amount before it is confirmed.`, partOnly: false }
}
