/**
 * MANUAL MIRROR of src/lib/todos/copy.ts (Deno edge functions cannot import from src/).
 * Keep the code identical; only import specifiers and comments may differ.
 * Enforced by scripts/check-contract-drift.mjs.
 */
/**
 * Every user-facing string and deep link the to-dos engine produces, in one
 * place (proposal 3.3 / 3.4). Components and emails import from here instead
 * of re-typing copy. Pure.
 */
import { formatDateShort, formatDay } from '../time/format.ts'
import { tripZone } from '../time/tripToday.ts'
import { isYmd } from '../time/ymd.ts'
import { endOfDayInZone, todayInZone, toInstant } from '../time/zones.ts'
import type { TodoKind } from './types.ts'

// ---------------------------------------------------------------------------
// Deep links (?open=...), proposal 3.4
// ---------------------------------------------------------------------------

/** Build the `?open=` query string. Values with an id use `name:<id>`. */
const open = (value: string) => `?open=${value}`

export const DEEP_LINKS = {
  /** Today, scrolled to Your to-dos. Header pill + every email footer. */
  todos: () => open('todos'),
  /** StatusModal ("Are you coming?"). */
  rsvp: () => open('rsvp'),
  /** AnswerFlow on one question (a Decided question opens its card). */
  question: (sectionId: string) => open(`question:${sectionId}`),
  /** AnswerFlow over all open answers. */
  answerAll: () => open('answer-all'),
  /** To-dos sheet with this action highlighted. */
  todo: (actionId: string) => open(`todo:${actionId}`),
  /** To-dos sheet with this packing item highlighted. */
  bring: (checklistId: string) => open(`bring:${checklistId}`),
  /** Money > Settle up. */
  settle: () => open('settle'),
  /** MarkPaid / confirm sheet for one settlement. */
  payment: (settlementId: string) => open(`payment:${settlementId}`),
  /** Travel details sheet. */
  travelDetails: () => open('travel-details'),
  /** PlanItemSheet for a plan event or option. */
  item: (eventOrOptionId: string) => open(`item:${eventOrOptionId}`),
  /** NEW in 1A: itemised expense claim sheet (or /claim/:code page) for one expense. */
  claim: (expenseId: string) => open(`claim:${expenseId}`),
  /** NEW in 1A: organizer setup steps (invite / first question). */
  setup: () => open('setup'),
  /** Slice 4E: Manage > Decide for one open question (org_decide / org_tie). */
  decide: (sectionId: string) => open(`decide:${sectionId}`),
  /** Organiser: People, where the waitlist lives and a free place can be offered. */
  waitlist: () => open('waitlist'),
  /** Slice 4E: Mark booked for one decided option (org_book). */
  book: (optionId: string) => open(`book:${optionId}`),
} as const

/** `/{tripId}?open=...` for `navigate()` or an email. */
export function todoHref(tripId: string, todo: { link: string }): string {
  return `/${tripId}${todo.link}`
}

// ---------------------------------------------------------------------------
// Formatting helpers (pure, no Intl locale surprises in tests)
// ---------------------------------------------------------------------------

/** `12 Dec` from a YYYY-MM-DD date, or from an ISO timestamp read on the trip's calendar. */
export function formatDayMonth(value: string, tz: string = tripZone(null)): string {
  return formatDateShort(isYmd(value) ? value : todayInZone(value, tz))
}

/**
 * "answer by Fri" when the deadline is within the next 6 days, otherwise
 * "answer by Fri 21 Nov" (answers are still accepted later, so never "closes"). After the deadline: "answers were due Fri 21 Nov".
 * The day is the one on the trip's calendar.
 */
export function closesLabel(deadline: string, now: Date, tz: string = tripZone(null)): string {
  const at = toInstant(isYmd(deadline) ? endOfDayInZone(deadline, tz) : deadline)
  if (!at) return ''
  const full = formatDay(todayInZone(at, tz))
  if (at.getTime() < now.getTime()) return `answers were due ${full}`
  const days = (at.getTime() - now.getTime()) / 86_400_000
  return days < 6 ? `answer by ${full.split(' ')[0]}` : `answer by ${full}`
}

/** To-dos print money with the one formatter, always with the currency's full minor units. */
export { formatMoneyExact as formatMoney } from '../money/format.ts'

// ---------------------------------------------------------------------------
// Row copy, proposal 3.3
// ---------------------------------------------------------------------------

/** Primary button text per kind. `answer` becomes "Choose" for Own choice (see `answerActionLabel`). */
export const TODO_ACTION_LABEL: Record<TodoKind, string> = {
  rsvp: 'Answer',
  answer: 'Answer',
  task: 'Done',
  pay: 'Pay',
  confirm_payment: 'Answer',
  respond_payment: 'Respond',
  claim: 'Pick',
  travel: 'Add',
  waitlist_offer: 'Respond',
  org_decide: 'Decide',
  org_tie: 'Choose winner',
  org_book: 'Mark booked',
  org_setup: 'Set up',
}

export function answerActionLabel(shape: 'group' | 'own'): string {
  return shape === 'own' ? 'Choose' : 'Answer'
}

export const rsvpTitle = (tripName: string) => `Are you coming to ${tripName}?`

/** Replies are closed but a place is still free: no due date, never overdue. */
export const rsvpLateTitle = (tripName: string) => `There's still a place on ${tripName} — are you coming?`

/** "Group choice · 4 of 9 answered · answer by Fri" / "Choose your own · 3 of 9 done". */
export function answerSubtitle(
  shape: 'group' | 'own',
  done: number,
  total: number,
  closes: string | null
): string {
  const parts =
    shape === 'own'
      ? ['Choose your own', `${done} of ${total} done`]
      : ['Group choice', `${done} of ${total} answered`]
  if (closes) parts.push(closes)
  return parts.join(' · ')
}

/** "Everyone · due 12 Dec" / "You · was due 5 Jan" / "You". A date that has passed is named, never counted. */
export function taskSubtitle(who: 'Everyone' | 'You', due: string | null, overdueDays: number | null): string {
  if (due && overdueDays != null && overdueDays > 0) return `${who} · was due ${formatDayMonth(due)}`
  return due ? `${who} · due ${formatDayMonth(due)}` : who
}

/** How many payments look the same, in words up to ten: "…or three?". */
export const countWord = (n: number) => ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n - 2] ?? String(n)

export const bringTitle = (item: string) => `🎒 Bring: ${item}`
export const payTitle = (toName: string, amount: string) => `Pay ${toName} ${amount}`
export const settleUpTitle = (amount: string) => `Settle up: you owe ${amount}`
/** Informational line (NOT a to-do): the person owes money before balances are frozen. Paying now is their choice. */
/** In place of "You can pay now" while payments that look the same are unanswered (`payOnHold`). */
export const settleUpOnHoldText = (amount: string, onHold: number) => {
  const word = countWord(onHold)
  return `You owe ${amount}. ${word[0]!.toUpperCase()}${word.slice(1)} payments look the same, so hold off paying until that's sorted out.`
}
/** `counting`: `countingSentence`, for somebody whose figure counts money they have not confirmed. */
export const settleUpInfoText = (amount: string, counting?: string, onHold = 0) => {
  if (counting) return `You owe ${amount}, c${counting.slice(1)}`
  return onHold ? settleUpOnHoldText(amount, onHold) : `You owe ${amount}. You can pay now, and if expenses change later, only the difference is left.`
}
export const confirmPaymentGroupTitle = (fromName: string) => `Did ${fromName}'s payment arrive?`
export const confirmPaymentGroupDetail = (n: number) => `${n} payments to confirm`
/** Detail line of the organiser's freeze item: how many still owe (not who can act). */
export const unblocksLabel = (n: number, held = 0) => {
  const who = (k: number) => `${k} ${k === 1 ? 'person has' : 'people have'}`
  // somebody who owes only because of money not yet confirmed has a payment to confirm, never something to pay
  if (held === 0) return `${who(n)} something to pay`
  const waiting = 'a payment not confirmed yet'
  return n === held ? `${who(held)} ${waiting}` : `${who(n - held)} something to pay, ${held} ${held === 1 ? 'has' : 'have'} ${waiting}`
}
/** Heading above the names on a shared organiser item: they CAN do it, none of them individually owes it. */
export const anyOrganizerLabel = (n: number) => `Any organiser can do this (${n})`
export const freezeBalancesTitle = 'Freeze balances'
export const FREEZE_BALANCES_SUBTITLE = 'The trip is over. Freeze balances so the amounts stay put while people pay.'
export const respondPaymentTitle = (receiverName: string, amount: string) => `${receiverName} says your ${amount} hasn't arrived`
export const confirmPaymentTitle = (fromName: string, amount: string) => `Did ${fromName}'s ${amount} arrive?`
/** Two or more waiting payments that look like the same one: one to-do for the group. */
export const lookAlikePaymentTitle = (fromName: string, amount: string, count = 2) => `Did you get one ${amount} from ${fromName}, or ${countWord(count)}?`
export const LOOK_ALIKE_LABEL = 'See the payments'
/** Tells two otherwise identical payment lines apart ("Did Tim's £619.18 arrive? (12 Jun)"). */
export const distinguishedTitle = (title: string, label: string) => `${title} (${label})`
export const claimTitle = (description: string, amount: string) => `What did you have on ${description}? (${amount})`
/** Claim to-do, receipts sent to the table. The payer (or a manager) put this person down for items: they still have to reply. */
export const claimPutDownTitle = (payerName: string, amount: string | null, description: string) =>
  amount ? `${payerName} put you down for ${amount}. Is that right?` : `${payerName} put you down for items on ${description}. Is that right?`
/** Claim to-do: the person claimed something themselves but has not said "That's everything" yet. */
export const claimFinishTitle = (description: string) => `Is that everything you had on ${description}?`
export const CLAIM_CHECK_LABEL = 'Check'
export const CLAIM_FINISH_LABEL = 'Finish'
/**
 * "Fri 20 Nov": the claim deadline as people read it, on the READER'S clock (the same rule as the signed-in screens and the public page, which
 * show the local time first and the UTC time in brackets). Only emails and the public page's brackets spell the day in UTC.
 */
export function formatWeekdayDayMonth(value: string): string {
  return formatDay(value.slice(0, 10))
}
/** Second line of a claim to-do on a receipt sent to the table: "Reply by Fri 20 Nov", with the receipt's name first only when the title does not say it. */
export const claimSubtitle = (description: string | null, deadline: string | null) =>
  [description, deadline ? `Reply by ${formatWeekdayDayMonth(deadline)}` : null].filter(Boolean).join(' · ') || null
/** The payer, before sending: someone is put down or items are unassigned. */
export const sendToTableTitle = (description: string) => `Send ${description} to the table`
export const sendToTableSubtitle = (people: number, unassigned: string | null) =>
  [people > 0 ? `${people} ${people === 1 ? 'person' : 'people'} put down` : '', unassigned ? `${unassigned} unassigned` : ''].filter(Boolean).join(' · ')
export const SEND_TO_TABLE_LABEL = 'Send'
/** The payer, after the deadline, while the receipt is still open (the job has not applied it, or applying failed). */
export const sortOutRestTitle = (description: string, unassigned: string | null, notReplied: number) =>
  unassigned ? `${description}: ${unassigned} nobody has picked` : `${description}: ${notReplied} ${notReplied === 1 ? "person hasn't" : "people haven't"} replied`
export const SORT_OUT_LABEL = 'Sort out'
/** Waiting on, under a receipt: "3 of 8 have replied". */
export const repliedLabel = (done: number, total: number) => `${done} of ${total} have replied`
export const TRAVEL_TITLE = 'Add your flights or travel times'
export const waitlistOfferTitle = (tripName: string) => `There's a place for you on ${tripName}`

export function orgDecideTitle(
  question: string,
  reason: { kind: 'deadline_passed'; answered: number; total: number } | { kind: 'all_answered'; total: number }
): string {
  return reason.kind === 'deadline_passed'
    ? `Decide: ${question} (${reason.answered} of ${reason.total} have answered)`
    : `Decide: ${question} (all ${reason.total} answered)`
}
export const orgDecideShortTitle = (question: string) => `Decide: ${question}`
export const orgBookTitle = (option: string) => `Book: ${option}`
export const orgTieTitle = (question: string) => `Tie: choose a winner for ${question}`
/** Own-choice question past its deadline: nothing to decide, the organizer only closes answers. */
export const orgCloseAnswersTitle = (question: string) => `Close answers for ${question}`
/** Subline of a tie to-do: the options that share the top score. */
export const orgTieSubtitle = (optionTitles: ReadonlyArray<string>) => `Tied: ${optionTitles.join(' · ')}`
export const ORG_SETUP_INVITE_TITLE = 'Invite people to the trip'
/** A place is free, people are waiting for it, and nobody has been offered it. */
export const orgOfferPlaceTitle = (tripName: string) => `A place is free on ${tripName} — offer it to the waitlist`
export const ORG_SETUP_QUESTION_TITLE = 'Ask the group your first question'

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------

/** Header pill, dashboard badge: "3 to-dos" (hide at 0). */
export const todoCountLabel = (n: number) => `${n} to-do${n === 1 ? '' : 's'}`

export const TODO_EMPTY_STATE = {
  headline: "You're all set ✓",
  body: "Nothing needs you right now. We'll email you if that changes.",
} as const

/** "Answer all (3) · about 2 min →" shown when there are 2 or more answer to-dos. */
export function answerAllLabel(count: number): string {
  const minutes = Math.max(1, Math.round(count * 0.7))
  return `Answer all (${count}) · about ${minutes} min →`
}

export const WAITING_ON_EMPTY = 'Nobody has anything left to do right now.'

/** Email footer link text (every email links to `?open=todos`). */
export const EMAIL_TODOS_FOOTER = 'See all your to-dos'

/** Organizer card on Today: "As organizer: waiting on 6 people · 2 to decide · 1 to book". */
export function organiserSummary(waitingPeople: number, toDecide: number, toBook: number, tied = 0): string {
  const parts = [`waiting on ${waitingPeople} ${waitingPeople === 1 ? 'person' : 'people'}`]
  if (toDecide > 0) parts.push(`${toDecide} to decide`)
  if (tied > 0) parts.push(`${tied} tied`)
  if (toBook > 0) parts.push(`${toBook} to book`)
  return `As organiser: ${parts.join(' · ')}`
}

export const ORGANISER_GROUP_HEADING = 'For you as organiser'
