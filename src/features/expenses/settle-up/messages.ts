/**
 * The messages Settle up writes for the person to send themselves. Words and figures only: never anybody's bank details, handle or email address.
 * Names are first names, as the person would write them.
 */

import { fromMinorUnits, toMinorUnits } from '../../../lib/money/minorUnits'
import { formatMoney } from '../lib/formatMoney'
import type { PayPermit } from '../../../lib/money/payGate'

export interface PaymentToSay {
  from: string
  to: string
  /** Already formatted: "£1,205.45". */
  amount: string
  /** The payer's gate said yes: nobody else is named as still to pay. */
  permit: PayPermit
}

export interface Reminder {
  name: string
  amount: string
  trip: string
  link: string
  /** The sender has saved a way to be paid. */
  hasDetails: boolean
  /** The amount is a debt plus money I sent them that is still waiting (141 P35): what each part is, and the day I sent it. */
  lent?: { owed: string; sent: string; day: string }
  /** What they have already paid me of this, confirmed (141 P36). */
  seen?: string
}

/** To somebody who owes me (141 P33 to P36). The link is the last line, alone. */
export function reminderMessage(_permit: PayPermit, a: Reminder): string {
  const details = a.hasDetails ? 'My payment details are in the app.' : "Tell me how you'd like to pay and I'll send my details."
  const ask = `Hi ${a.name}, when you get a moment, could you send me ${a.seen ? 'the other ' : ''}${a.amount} for ${a.trip}?`
  const body =
    a.lent && a.hasDetails
      ? `That's the ${a.lent.owed} from the trip plus the ${a.lent.sent} I sent you on ${a.lent.day}. If the ${a.lent.sent} didn't reach you, just say so in the app. My payment details are there too.`
      : a.seen
        ? `I've seen the ${a.seen} you sent, thanks. ${details}`
        : details
  return `${ask} ${body}\n${a.link}`
}

/** To the organisers, from somebody who wants the final amounts (141 P40). */
export const freezeRequestMessage = (a: { trip: string; link: string; organisers: ReadonlyArray<string> }): string => {
  const hi = a.organisers.length === 1 ? `Hi ${a.organisers[0]},` : a.organisers.length === 2 ? 'Hi both,' : a.organisers.length > 2 ? 'Hi all,' : 'Hi,'
  return `${hi} I think everything is in for ${a.trip}. If you agree, could you tap Freeze balances in Settle up? Then the amounts stay put while we all pay.\n${a.link}`
}

/** 141 P38 and P39. `combined`: somebody listed may be paying somebody other than who paid for them. */
export const whoPaysWhomMessage = (a: { trip: string; payments: ReadonlyArray<PaymentToSay>; day: string; link: string; combined: boolean }): string =>
  [
    `${a.trip}, who pays whom as of ${a.day}:`,
    ...a.payments.map((p) => `${p.from} pays ${p.to} ${p.amount}`),
    ...(a.combined ? ['Some are combined, so you may be paying somebody other than who paid for you.'] : []),
    'Already paid? Mark it in the app and it drops off the list.',
    a.link,
  ].join('\n')

/** "Once everything is in, Olivia or Marcus freezes balances, so the amounts stay put. You can pay before that." */
export function whoFreezesLine(organiserNames: ReadonlyArray<string>, readerPays: PayPermit | null): string {
  const names = organiserNames.map((n) => n.trim()).filter(Boolean)
  const who = names.length === 0 ? 'an organiser' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
  return `Once everything is in, ${who} freezes balances, so the amounts stay put.${readerPays ? ' You can pay before that.' : ''}`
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
