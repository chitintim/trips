/**
 * "Where you stand": the first card on a live trip says how the person stands and the one thing to do next. Pure: the order of what comes first, and the
 * words. Nothing here works out money; the to-dos it reads carry their own.
 */
import { formatDeadline } from '../../../lib/time/format'
import { diffDays } from '../../../lib/time/ymd'
import type { Todo } from '../../../lib/todos/types'
import { tickTarget, todoMeta, todoTitle } from './todoRows'

/** How close the trip has to be for "add your travel" to be the next thing. */
export const TRAVEL_SOON_DAYS = 30

export const NOTHING_NEEDS_YOU = 'Nothing needs you right now.'
/**
 * The card's words while to-dos are still listed under it. "Nothing needs you" would contradict the list, and these say only what is sure: a late one is
 * the card's own step. The dashboard's count (my_dashboard) asks for a to-do only once it is late, so the two agree.
 */
export const NOTHING_LATE = 'Nothing is late.'
export const todosBelowLine = (n: number): string => (n === 1 ? 'Your to-do is below.' : `Your ${n} to-dos are below.`)
export const WILL_EMAIL = "We'll email you if that changes."
export const JUST_JOINED = "You're in. Next: add when you arrive."

export function ordinal(n: number): string {
  const tens = n % 100
  const last = n % 10
  const suffix = tens >= 11 && tens <= 13 ? 'th' : last === 1 ? 'st' : last === 2 ? 'nd' : last === 3 ? 'rd' : 'th'
  return `${n}${suffix}`
}

export interface StandingInput {
  trackingOn: boolean
  status: string | null | undefined
  /** 1-based place in the waitlist's queue. */
  waitlistPosition: number | null
  /** When the offer of a place runs out; null when there is no live offer. */
  offerEndsAt: string | null
  tripZone: string
  now: Date
  /** Coming, but an organiser still has to give them a place (the same line "Good to have" then says in full). */
  unplaced?: boolean
}

/** Line 1: how you stand. Null when replies are off, or there is nothing to say (no reply yet: the question itself is elsewhere). */
export function standingLine({ trackingOn, status, waitlistPosition, offerEndsAt, tripZone, now, unplaced }: StandingInput): string | null {
  if (!trackingOn) return null
  if (offerEndsAt) return `There's a place for you until ${formatDeadline(offerEndsAt, tripZone, { now })}`
  switch (status) {
    case 'confirmed':
      return unplaced ? "You're down as coming" : "You're going"
    case 'interested':
    case 'conditional':
      return "You're not sure yet"
    case 'waitlist':
      return waitlistPosition ? `You're ${ordinal(waitlistPosition)} on the waitlist` : "You're on the waitlist"
    case 'declined':
    case 'cancelled':
      return "You're not going"
    default:
      return null
  }
}

export type NextKind = 'offer' | 'confirm' | 'respond' | 'pay' | 'questions' | 'claim' | 'overdue' | 'joined' | 'travel' | 'reply' | 'organiser' | 'nothing'

export interface OrganiserNext {
  /** The row's id in the Organising list (a to-do id, or `cancel:<booking>`). */
  id: string
  title: string
  meta?: string
  button: string
}

export interface NextThing {
  kind: NextKind
  title?: string
  meta?: string
  button?: string
  /** An `?open=` link the button goes to. */
  link?: string
  /** A tick-off to-do: the button ticks it where it is. */
  tick?: Todo
  /** The to-dos (and Organising rows) this card stands for: the lists below leave them out. */
  ids: string[]
  overdue?: boolean
}

export interface NextInput {
  /** The person's own to-dos as shown (held ones are not here). */
  todos: ReadonlyArray<Todo>
  offer: boolean
  /** They said "I'm in" while this page was open and have no travel down yet. */
  justJoined: boolean
  /** Whole days until the trip starts, on the trip's calendar. */
  daysToStart: number
  organiser: OrganiserNext | null
  /** Reminders are on for the trip and for the person. */
  willEmail: boolean
}

const isPayerReceipt = (t: Todo) => t.kind === 'claim' && t.id.endsWith(':payer')

/** Line 2: the first of these that applies. */
export function nextThing({ todos, offer, justJoined, daysToStart, organiser, willEmail }: NextInput): NextThing {
  const mine = todos.filter((t) => t.group === 'personal')
  const first = (kind: Todo['kind']) => mine.find((t) => t.kind === kind)
  const offerIds = mine.filter((t) => t.kind === 'waitlist_offer').map((t) => t.id)
  if (offer) return { kind: 'offer', ids: offerIds }

  const one = (kind: NextKind, t: Todo, button: string, extra: Partial<NextThing> = {}): NextThing => ({
    kind,
    title: todoTitle(t),
    meta: todoMeta(t),
    button,
    link: t.link,
    ids: [t.id],
    overdue: t.overdue,
    ...extra,
  })

  const confirm = first('confirm_payment')
  if (confirm) return one('confirm', confirm, confirm.actionLabel)
  const respond = first('respond_payment')
  if (respond) return one('respond', respond, 'Respond')
  const pay = first('pay')
  if (pay) return one('pay', pay, 'Pay')

  const travel = first('travel')
  if (justJoined) return { kind: 'joined', title: JUST_JOINED, button: 'Add your travel', link: '?open=travel-details', ids: travel ? [travel.id] : [] }

  const answers = mine.filter((t) => t.kind === 'answer')
  if (answers.length > 0) {
    const n = answers.length
    const minutes = Math.max(1, Math.round(n * 0.7))
    return {
      kind: 'questions',
      button: `Answer ${n} ${n === 1 ? 'question' : 'questions'}`,
      meta: n === 1 ? answers[0].title : `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
      link: n === 1 ? answers[0].link : '?open=answer-all',
      ids: answers.map((t) => t.id),
      overdue: false,
    }
  }

  const claim = mine.find((t) => t.kind === 'claim' && !isPayerReceipt(t))
  if (claim) return one('claim', claim, claim.actionLabel)

  const late = mine.find((t) => t.overdue)
  if (late) return tickTarget(late) ? one('overdue', late, 'Mark done', { tick: late, link: undefined }) : one('overdue', late, late.kind === 'travel' ? 'Add your travel' : late.actionLabel)

  if (travel && daysToStart <= TRAVEL_SOON_DAYS) return one('travel', travel, 'Add your travel')
  const reply = first('rsvp')
  if (reply) return one('reply', reply, 'Answer')

  if (organiser) return { kind: 'organiser', title: organiser.title, meta: organiser.meta, button: organiser.button, ids: [organiser.id] }
  if (mine.length > 0) return { kind: 'nothing', title: NOTHING_LATE, meta: todosBelowLine(mine.length), ids: [] }
  return { kind: 'nothing', title: NOTHING_NEEDS_YOU, meta: willEmail ? WILL_EMAIL : undefined, ids: [] }
}

/** The order the list below keeps: the same as the card's. Anything else follows, in the engine's order. */
export function listOrder(a: Todo, b: Todo): number {
  const rank = (t: Todo) =>
    t.kind === 'confirm_payment' ? 0 : t.kind === 'respond_payment' ? 1 : t.kind === 'pay' ? 2 : t.kind === 'answer' ? 3 : t.kind === 'claim' && !isPayerReceipt(t) ? 4 : t.overdue ? 5 : t.kind === 'travel' ? 6 : 7
  return rank(a) - rank(b)
}

/**
 * "Reminders are on for the trip and for the person": the trip's switch (chase_settings), the person's own mute on this trip, and their profile's emails.
 * Only then may the app say that an email will follow.
 */
export function remindersReach(trip: { enabled: boolean; paused: boolean }, person: { reminders_muted?: boolean | null } | null | undefined, emailsOn: boolean | null | undefined): boolean {
  return trip.enabled && !trip.paused && !!person && person.reminders_muted !== true && emailsOn !== false
}

/** Whole days from today (the trip's) to the start. */
export function daysToStart(today: string, start: string): number {
  return diffDays(today, start) ?? 0
}
