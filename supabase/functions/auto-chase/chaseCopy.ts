// Email wording for the reminder engine, in the approved vocabulary (question / answer / to-do / "Are you coming?" / payment; docs/GLOSSARY.md).
// Pure, so the strings are unit-testable. Row titles reuse the app's own builders from _shared/todos/copy.ts (a mirror of src/lib/todos/copy.ts) so
// an email line reads exactly like the to-do it points at.
//
// TIMES. A moment (a question closing, an offer running out) is written on the RECIPIENT's clock with the zone named: "Fri 12 Dec, 17:00 (HK time)".
// A calendar date (a reply-by day, a to-do's due date, a date someone gave) has no clock and is written as the date. Never "UTC" unless the person's zone is UTC.
import { claimTitle, formatMoney, lookAlikePaymentTitle, rsvpTitle, TRAVEL_TITLE, waitlistOfferTitle } from '../_shared/todos/copy.ts'
import { formatDay, formatDeadline } from '../_shared/time/format.ts'
import type { PayPermit } from '../_shared/money/payGateTypes.ts'

/** "Fri 12 Dec, 17:00 (HK time)": a moment on the recipient's clock, zone always named. */
export function momentText(iso: string, zone: string, now: Date): string {
  return formatDeadline(iso, zone, { always: true, now })
}

/** "Fri 12 Dec": a calendar date. */
export function dateText(date: string): string {
  return formatDay(date.slice(0, 10))
}

/** Own choice -> 'Choose your own for "X"'; Group choice -> plain "answer". */
export function answerDescription(title: string, ownChoice: boolean, voteDeadlineIso: string, zone: string, now: Date): string {
  const lead = ownChoice ? `Choose your own for "${title}"` : `Answer the question "${title}"`
  return `${lead} before ${momentText(voteDeadlineIso, zone, now)}`
}

/** `replyByDay` is the calendar day the reply-by ends on (the trip's clock). */
export function rsvpDescription(tripName: string, replyByDay: string): string {
  return `${rsvpTitle(tripName)} Please reply by ${dateText(replyByDay)}.`
}

export function conditionalDateDescription(tripName: string, conditionalDate: string): string {
  return `You said you'd know by ${dateText(conditionalDate)}. ${rsvpTitle(tripName)}`
}

export function waitlistOfferDescription(tripName: string): string {
  return `${waitlistOfferTitle(tripName)}.`
}

export function claimDescription(expenseDescription: string, amount: number, currency: string): string {
  return claimTitle(expenseDescription, formatMoney(amount, currency))
}

/** "£120.00 to send Tim for Japow 2027". Without a known payee name: "£120.00 to send for ...". */
export function payDescription(_permit: PayPermit, tripName: string, amount: number, currency: string | null, payeeName?: string | null): string {
  const who = payeeName ? ` ${payeeName}` : ''
  return `${formatMoney(amount, currency || 'GBP')} to send${who} for ${tripName}`
}

/** The subject line of the row that asks somebody to pay. */
export const payRowTitle = (_permit: PayPermit, payeeName?: string | null): string => `Pay ${payeeName ?? 'your share'} to settle up`

/** "Did £42.50 from Sam arrive? (Japow 2027)". Without a known payer name: "Did £42.50 arrive? ...". */
export function confirmPaymentDescription(tripName: string, amount: number, currency: string | null, payerName?: string | null): string {
  const money = formatMoney(amount, currency || 'GBP')
  return `Did ${money}${payerName ? ` from ${payerName}` : ''} arrive? (${tripName})`
}

/** One line for payments that look like the same one, as the to-do asks it. */
export function lookAlikePaymentDescription(tripName: string, amount: number, currency: string | null, payerName?: string | null, count = 2): string {
  return `${lookAlikePaymentTitle(payerName || 'someone', formatMoney(amount, currency || 'GBP'), count)} (${tripName})`
}

const plural = (n: number, one: string, many: string = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "starts tomorrow" / "starts in 12 days": from the real number of calendar days. */
export function startsIn(days: number): string {
  return days === 1 ? 'starts tomorrow' : `starts in ${plural(days, 'day')}`
}

export function travelDescription(tripName: string, days: number): string {
  return `${TRAVEL_TITLE}: "${tripName}" ${startsIn(days)}.`
}

export function noTransportDescription(tripName: string, days: number): string {
  return `"${tripName}" ${startsIn(days)} and nobody has added flights or trains yet. Worth asking around?`
}

export function checkinDescription(bookingTitle: string, ref: string): string {
  return `The trip starts tomorrow. Check in for "${bookingTitle}" (ref ${ref}).`
}

export function actionDescription(chip: string, title: string, tripName: string, deadlineLabel: string): string {
  // "Was due 5 Jan" already names the day
  return `${chip}: "${title}" for "${tripName}"${chip.startsWith('Was due') ? '' : ` (${deadlineLabel})`}`
}
