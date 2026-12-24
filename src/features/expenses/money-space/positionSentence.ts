/**
 * The one sentence under the Money headline: the parts of the figure above it, so that they add up as printed. Pure: it only words the figures
 * `explainMoneyPosition` worked out. A part that is zero is left out; a payment waiting in either direction is always one of the parts.
 */
import { formatMoney } from '../../../lib/money/format'
import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import type { MoneyEquation } from '../../../lib/cost/moneyEquation'

export function positionSentence(eq: MoneyEquation): string | null {
  const parts = positionParagraphs(eq)
  return parts.length > 0 ? parts.join(' ') : null
}

/** The same sentence as short paragraphs (what made the figure, what is waiting, what was carried over), so none is a long run of small text. */
export function positionParagraphs(eq: MoneyEquation): string[] {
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
  // An over-claimed or rounded receipt can leave the payer's part below nothing: said as that, never as "your part is -¥1".
  if (share < 0) out.push(paid ? `You paid ${money(paid)}, and ${money(-share)} more than that is counted as claimed back.` : `${money(-share)} is counted to you from receipts claimed over their total.`)
  else if (paid && share) out.push(`You paid ${money(paid)} and your part is ${money(share)}.`)
  else if (paid) out.push(`You paid ${money(paid)}.`)
  else if (share) out.push(`Your part is ${money(share)}.`)
  if (paidBackToYou) out.push(`${money(paidBackToYou)} has been paid back to you.`)
  if (paidBack) out.push(`You have paid back ${money(paidBack)}.`)
  const beforeWaiting = out.length
  if (received) out.push(`${money(received)}${paidBackToYou ? ' more' : ''} is waiting for you to confirm.`)
  if (sent) out.push(`${money(sent)} you sent is waiting to be confirmed.`)

  const afterWaiting = out.length

  // Carried over, or moved away: one sentence per trip and direction.
  const carried = new Map<string, { label: string; owe: boolean; moved: boolean; total: number }>()
  for (const c of eq.carriedOver) {
    const owe = c.direction === 'owed_by_you'
    const moved = !!c.moved
    const key = `${moved}:${owe}:${c.tripLabel}`
    carried.set(key, { label: c.tripLabel, owe, moved, total: (carried.get(key)?.total ?? 0) + minor(c.amount) })
  }
  for (const c of carried.values()) {
    // A moved line counts the other way round from the debt it was.
    if (c.moved) out.push(`${money(c.total)}${c.owe ? ' owed to you' : ' you owed'} was moved to ${c.label}.`)
    else out.push(`${money(c.total)}${c.owe ? ' you owe' : ''} is carried over from ${c.label}.`)
  }

  // A frozen trip reads "All square" over the odd penny its old sums left: say so, or the parts above would not come to nothing.
  if (minor(eq.position) === 0 && !eq.stale) {
    const left = minor(eq.net) + sent - received
    if (left !== 0) out.push(`${money(Math.abs(left))} ${left > 0 ? 'owed to you' : 'you owe'} is left from rounding when balances were frozen.`)
  }
  return [out.slice(0, beforeWaiting), out.slice(beforeWaiting, afterWaiting), out.slice(afterWaiting)].filter((p) => p.length > 0).map((p) => p.join(' '))
}
