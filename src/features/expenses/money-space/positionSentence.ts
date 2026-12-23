/**
 * The one sentence under the Money headline: the parts of the figure above it, so that they add up as printed. Pure: it only words the figures
 * `explainMoneyPosition` worked out. A part that is zero is left out; a payment waiting in either direction is always one of the parts.
 */
import { formatMoney } from '../../../lib/money/format'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'

export function positionSentence(eq: MoneyEquation): string | null {
  const cur = eq.currency
  const minor = (v: number) => toMinorUnits(v, cur)
  const money = (m: number) => formatMoney(fromMinorUnits(m, cur), cur, { mode: 'exact' })
  const sent = minor(eq.sentWaiting)
  const received = minor(eq.receivedWaiting)
  const paid = minor(eq.paid)
  const share = minor(eq.share)
  const paidBackToYou = minor(eq.receivedConfirmed)
  const paidBack = minor(eq.sentConfirmed)

  const out: string[] = []
  if (paid && share) out.push(`You paid ${money(paid)} and your part is ${money(share)}.`)
  else if (paid) out.push(`You paid ${money(paid)}.`)
  else if (share) out.push(`Your part is ${money(share)}.`)
  if (paidBackToYou) out.push(`${money(paidBackToYou)} has been paid back to you.`)
  if (paidBack) out.push(`You have paid back ${money(paidBack)}.`)
  if (received) out.push(`${money(received)}${paidBackToYou ? ' more' : ''} is waiting for you to confirm.`)
  if (sent) out.push(`${money(sent)} you sent is waiting to be confirmed.`)

  // Carried over: one sentence per trip and direction.
  const carried = new Map<string, { label: string; owe: boolean; total: number }>()
  for (const c of eq.carriedOver) {
    const owe = c.direction === 'owed_by_you'
    const key = `${owe}:${c.tripLabel}`
    carried.set(key, { label: c.tripLabel, owe, total: (carried.get(key)?.total ?? 0) + minor(c.amount) })
  }
  for (const c of carried.values()) out.push(`${money(c.total)}${c.owe ? ' you owe' : ''} is carried over from ${c.label}.`)

  // A frozen trip reads "All square" over the odd penny its old sums left: say so, or the parts above would not come to nothing.
  if (minor(eq.position) === 0 && !eq.stale) {
    const left = minor(eq.net) + sent - received
    if (left !== 0) out.push(`${money(Math.abs(left))} ${left > 0 ? 'owed to you' : 'you owe'} is left from rounding when balances were frozen.`)
  }
  return out.length > 0 ? out.join(' ') : null
}
