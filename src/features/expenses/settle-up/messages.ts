/**
 * The messages Settle up writes for the person to send themselves. Words and figures only: never anybody's bank details, handle or email address.
 * Names are first names, as the person would write them.
 */

import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { formatMoney } from '../lib/formatMoney'

export interface PaymentToSay {
  from: string
  to: string
  /** Already formatted: "£1,205.45". */
  amount: string
}

/** To somebody who owes me. `day` is "11 Jan": the figure can move, so it says when it was true. */
export const reminderMessage = (a: { name: string; amount: string; trip: string; link: string; day: string }): string =>
  `Hi ${a.name}, when you get a moment, could you send me ${a.amount} for ${a.trip}? How to pay me is here: ${a.link} (as of ${a.day})`

/** To an organiser, from somebody who wants the final amounts. */
export const freezeRequestMessage = (a: { trip: string; link: string }): string =>
  `Is everything in for ${a.trip}? If so, can you freeze balances so we all pay the final amounts? ${a.link}`

export const whoPaysWhomMessage = (a: { trip: string; payments: ReadonlyArray<PaymentToSay>; day: string; link: string }): string =>
  [`Who pays whom for ${a.trip} (as of ${a.day}):`, ...a.payments.map((p) => `${p.from} pays ${p.to} ${p.amount}`), a.link].join('\n')

/** "Olivia or Marcus freezes balances once everything is in." */
export function whoFreezesLine(organiserNames: ReadonlyArray<string>): string {
  const names = organiserNames.map((n) => n.trim()).filter(Boolean)
  const who = names.length === 0 ? 'An organiser' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
  return `${who} freezes balances once everything is in.`
}

/** "£265.00 owed to you from other trips". Candidates are only offered in this trip's own currency, so they can be added up. */
export function otherTripsLine(candidates: ReadonlyArray<{ netAmount: number; currency: string }>): string {
  const currency = candidates[0]?.currency ?? 'GBP'
  const sum = (sign: 1 | -1) => fromMinorUnits(candidates.reduce((t, c) => t + Math.max(0, sign * toMinorUnits(c.netAmount, currency)), 0), currency)
  const owed = sum(1)
  const owe = sum(-1)
  const parts = [owed > 0 ? `${formatMoney(owed, currency)} owed to you` : '', owe > 0 ? `${formatMoney(owe, currency)} you owe` : ''].filter(Boolean)
  return `${parts.join(', ')} from other trips`
}
