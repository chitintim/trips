/**
 * The messages Settle up writes for the person to send themselves. Words and figures only: never anybody's bank details, handle or email address.
 * Names are first names, as the person would write them.
 */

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
