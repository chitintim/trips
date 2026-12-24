/**
 * The daily email's subject and its one button: the most important thing and its day.
 *   "Japow 2027: reply by Friday"   "Japow 2027: 3 questions close tomorrow"   "2 trips need you: reply today"
 * At most 60 characters; no other person's name and no amount (the phrases are fixed words, a count and a day). Pure.
 */
import { formatDay } from './time/format.ts'
import { diffDays } from './time/ymd.ts'

export const SUBJECT_MAX = 60

export interface SubjectItem {
  kind: string
  tripId: string
  tripName: string
  link: string
  /** The calendar day it is about (YYYY-MM-DD), when it has one. */
  day?: string | null
}

interface KindWords {
  /** Ties on the day are broken by this; lower matters more. */
  rank: number
  /** `n` things of this kind (and day); `when` is "today", "tomorrow", "Friday", "Mon 11 Jan" or null. */
  phrase: (n: number, when: string | null) => string
  button: string
  /** News, not something to do: a trip with only news does not "need you". */
  news?: true
}

/** Replying happens in the app, after signing in (review 143 item 16): the button says what pressing it will do. */
const REPLY_BUTTON = 'Open Trips to reply'
const question = (n: number, when: string | null) => `${n === 1 ? 'a question closes' : `${n} questions close`} ${when ?? 'soon'}`
const todoDue = (n: number, when: string | null) => `${n === 1 ? 'a to-do is' : `${n} to-dos are`} due ${when ?? 'soon'}`

const WORDS: Record<string, KindWords> = {
  pending_rsvp: { rank: 0, phrase: (_n, when) => (when ? `reply by ${when}` : 'are you coming?'), button: REPLY_BUTTON },
  conditional_date_arrived: { rank: 1, phrase: () => 'are you coming?', button: REPLY_BUTTON },
  unvoted_poll: { rank: 2, phrase: question, button: REPLY_BUTTON },
  unfilled_order: { rank: 2, phrase: question, button: REPLY_BUTTON },
  t1_checkin: { rank: 3, phrase: () => 'check in for your flight', button: 'See the booking' },
  overdue_action: { rank: 4, phrase: (n) => (n === 1 ? 'a to-do is still open' : `${n} to-dos are still open`), button: 'Open the to-do' },
  action_due_1d: { rank: 4, phrase: todoDue, button: 'Open the to-do' },
  action_due_7d: { rank: 4, phrase: todoDue, button: 'Open the to-do' },
  unclaimed_items: { rank: 5, phrase: (n) => (n === 1 ? 'what did you have?' : `${n} receipts to look at`), button: 'Pick what you had' },
  unconfirmed_settlement: { rank: 6, phrase: (n) => (n === 1 ? 'did a payment arrive?' : `${n} payments to check`), button: 'Check the payment' },
  unpaid_settlement: { rank: 7, phrase: (n) => (n === 1 ? 'a payment to make' : `${n} payments to make`), button: 'See what to pay' },
  t14_missing_arrival: { rank: 8, phrase: () => 'add your travel', button: 'Add your travel' },
  unclaimed_todo: { rank: 9, phrase: (n) => (n === 1 ? 'a to-do needs someone' : `${n} to-dos need someone`), button: 'Open the to-do' },
  t30_no_transport: { rank: 10, phrase: () => 'no travel planned yet', button: 'Open the trip' },
  group_update: { rank: 11, phrase: (n) => (n === 1 ? 'news from the group' : `${n} messages from the group`), button: 'Open the trip', news: true },
  decision: { rank: 12, phrase: (n) => (n === 1 ? 'we have an answer' : `we have ${n} answers`), button: 'See the answer', news: true },
}
const OTHER: KindWords = { rank: 13, phrase: () => 'something to look at', button: 'Open the trip' }
const wordsFor = (kind: string): KindWords => WORDS[kind] ?? OTHER
/** The to-do stages share one phrase per day. */
const family = (kind: string): string => (kind === 'action_due_7d' || kind === 'action_due_1d' ? 'due' : kind === 'unfilled_order' ? 'unvoted_poll' : kind)

/** "today", "tomorrow", "Friday" within the week, else "Mon 11 Jan"; null for a day already gone (the phrase says it is still open itself). */
export function dayWords(day: string | null | undefined, today: string): string | null {
  if (!day) return null
  const n = diffDays(today, day)
  if (n === null || n < 0) return null
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n < 7) return new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))
  return formatDay(day)
}

/** `Trip: phrase`, the trip's name shortened at a word (no ellipsis) when the two do not fit. */
function fit(lead: string, phrase: string): string {
  const room = SUBJECT_MAX - phrase.length - 2
  let name = lead.replace(/\s+/g, ' ').trim()
  if (name.length > room) {
    const cut = name.slice(0, room + 1)
    name = (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : name.slice(0, room)).replace(/[\s:,;.&+-]+$/, '')
  }
  return `${name}: ${phrase}`
}

export interface Lead { subject: string; button: { label: string; url: string } }

export function digestLead(items: readonly SubjectItem[], today: string): Lead {
  const urgency = (i: SubjectItem) => {
    if (i.kind === 'conditional_date_arrived' || i.kind === 'overdue_action') return 0
    const n = i.day ? diffDays(today, i.day) : null
    return n === null ? 100 : Math.max(0, n)
  }
  const needs = items.filter((i) => !wordsFor(i.kind).news)
  const pool = needs.length > 0 ? needs : items
  const first = [...pool].sort((a, b) => urgency(a) - urgency(b) || wordsFor(a.kind).rank - wordsFor(b.kind).rank)[0]
  if (!first) return { subject: 'News from your trips', button: { label: 'Open Trips', url: '' } }
  const words = wordsFor(first.kind)
  const same = pool.filter((i) => family(i.kind) === family(first.kind) && (i.day ?? '') === (first.day ?? ''))
  const phrase = words.phrase(same.length, dayWords(first.day, today))
  const trips = new Set(pool.map((i) => i.tripId)).size
  const subject = trips === 1 ? fit(first.tripName, phrase) : needs.length > 0 ? fit(`${trips} trips need you`, phrase) : `News from ${trips} trips`
  return { subject, button: { label: words.button, url: first.link } }
}
