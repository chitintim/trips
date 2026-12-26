import { formatDeadline } from '../../../lib/time/format'
import { tripZone } from '../../../lib/time/tripToday'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { SectionWithOptions, OptionVote } from '../../../lib/queries/usePlanning'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'
import type { Booking } from '../../../lib/queries/useBookings'
import type { Notification } from '../../../lib/queries/useNotifications'
import type { BlockerType } from '../../../shared/contracts/nudgeDraft'
import { computeWaitingOn } from '../../../lib/todos/computeTodos'
import { diffDays } from '../../../lib/time'
import { DAILY_LOCK_KIND, wasSent } from './emailLog'
import type { SnapshotAction, SnapshotChecklistItem, SnapshotTravelEvent, Todo, TodoKind, TripSnapshot } from '../../../lib/todos/types'

/**
 * Thin adapter between the to-dos engine and the organiser console.
 *
 * There is no longer any "blocker" rule of its own: who owes what is decided
 * by `computeWaitingOn` (src/lib/todos), the same engine that fills each
 * person's own to-dos, so the console and a participant's list cannot
 * disagree. This file only
 *   - maps a `Todo` to the `Blocker` shape the nudge composer and older
 *     consumers expect (`todoToBlocker`),
 *   - adds the console-only extras the engine does not model: last-reminded
 *     time, "needs a personal nudge" (auto-chase gave up) and upcoming
 *     booking cancellation deadlines,
 *   - keeps `computeBlockers(input)` working for callers that still hand in
 *     raw query data (Today's BlockersStrip).
 *
 * No React, no fetching.
 */

export type BlockerKind =
  | 'pending_rsvp'
  | 'due_conditional'
  | 'unvoted_poll'
  | 'unfilled_order'
  | 'unclaimed_items'
  | 'unconfirmed_settlement'
  | 'expiring_waitlist_offer'
  | 'booking_cancellation_deadline'
  | 'escalation'
  | 'task'
  | 'travel_details'
  | 'organiser'

export interface Blocker {
  kind: BlockerKind
  /** User who owes the action. */
  userId: string
  /** Short chip label (the to-do's own title, verbatim). */
  label: string
  /** Longer description for detail rows/sheets. */
  detail?: string
  /** Entity backing the blocker (expense/section/settlement/booking id). */
  entityId?: string
  /** Deadline driving urgency, if any (ISO string). */
  deadline?: string | null
  /**
   * nudge-draft blocker_type for the AI composer; null when the blocker has
   * no sensible nudge (e.g. a booking deadline is trip-level info).
   */
  nudgeType: BlockerType | null
  /** The to-do's own kind and deep link (`?open=…`), for the reminder message. Absent on rows not made from a to-do. */
  todoKind?: TodoKind
  link?: string
}

export interface PersonBlockers {
  userId: string
  name: string
  avatarUrl: unknown
  avatarData: unknown
  blockers: Blocker[]
  /** Auto-chase has sent `maxReminders`+ reminders for one thing with no result. */
  escalated?: boolean
  /** ISO time of the latest reminder logged for this person, or null. */
  lastRemindedAt?: string | null
}

export interface BlockersBoardData {
  people: PersonBlockers[]
  /** Trip-level (not person-actionable) warnings: upcoming cancellation deadlines. */
  bookingDeadlines: Blocker[]
  /** To-dos owed + booking deadlines (deadlines are not to-dos; see `todoCount`). */
  totalCount: number
  /** Sum of every person's to-do count: equals what each person sees. */
  todoCount: number
}

export interface ComputeBlockersInput {
  participants: ParticipantWithUser[]
  sections: SectionWithOptions[]
  votes: OptionVote[]
  expenses: ExpenseWithDetails[]
  settlements: Settlement[]
  bookings: Booking[]
  notifications: Notification[]
  /** Reminder count at which auto-chase stops and escalates (chase_settings.max_reminders, default 3). */
  maxReminders?: number
  now?: number
  /** How far ahead a booking cancellation deadline counts as "upcoming". Default 7 days. */
  bookingDeadlineWindowMs?: number
  /**
   * Whether the trip tracks RSVP confirmation status (trips.confirmation_enabled).
   * Only used when `trip` is not supplied. Defaults to true.
   */
  confirmationEnabled?: boolean
  /**
   * Optional engine inputs the legacy callers do not have. Pass them (or
   * better, use `useWaitingOn`) to get task / packing / travel to-dos too.
   */
  trip?: TripSnapshot['trip']
  actions?: ReadonlyArray<SnapshotAction>
  checklists?: ReadonlyArray<SnapshotChecklistItem>
  travelEvents?: ReadonlyArray<SnapshotTravelEvent>
  balances?: Readonly<Record<string, number>>
  /** What each person may be asked to pay (`payGate`): without it no payment is listed as theirs to make. */
  asks?: TripSnapshot['asks']
}

const DAY_MS = 24 * 60 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Nudge-draft blocker_type for a to-do (null = no AI draft, hand-written fallback). */
function nudgeTypeFor(todo: Todo): BlockerType | null {
  switch (todo.kind) {
    case 'rsvp':
    case 'waitlist_offer':
      return 'pending_rsvp'
    case 'answer':
      return 'unvoted_poll'
    case 'claim':
      return 'unclaimed_items'
    case 'pay':
    case 'respond_payment':
    case 'confirm_payment':
      return 'unpaid_settlement'
    default:
      return null
  }
}

function blockerKindFor(todo: Todo): BlockerKind {
  switch (todo.kind) {
    case 'rsvp':
      return 'pending_rsvp'
    case 'waitlist_offer':
      return 'expiring_waitlist_offer'
    case 'answer':
      return todo.shape === 'own' ? 'unfilled_order' : 'unvoted_poll'
    case 'claim':
      return 'unclaimed_items'
    case 'pay':
    case 'respond_payment':
    case 'confirm_payment':
      return 'unconfirmed_settlement'
    case 'task':
      return 'task'
    case 'travel':
      return 'travel_details'
    default:
      return 'organiser'
  }
}

/** True for to-dos the organiser owes themselves (decide / book / set up): never nudged. */
export function isOrganiserOwn(todo: Pick<Todo, 'group'>): boolean {
  return todo.group === 'organiser'
}

/**
 * Map one engine to-do to the `Blocker` the nudge composer takes. The label
 * is the to-do's own title, so the console reads exactly as the person's list.
 */
export function todoToBlocker(todo: Todo): Blocker {
  return {
    kind: blockerKindFor(todo),
    userId: todo.userId,
    label: todo.title,
    detail: todo.subtitle ? `${todo.title}. ${todo.subtitle}` : todo.title,
    // blocker_entity_id must be a UUID; synthetic ids ('pay:settle', trip id for rsvp) are left out.
    entityId: todo.kind !== 'rsvp' && todo.kind !== 'waitlist_offer' && UUID_RE.test(todo.entityId) ? todo.entityId : undefined,
    deadline: todo.due,
    nudgeType: nudgeTypeFor(todo),
    todoKind: todo.kind,
    link: todo.link,
  }
}

const LAST_REMINDED_RECENT_DAYS = 14

/** A reminder from months ago on a finished trip is noise: show it when recent, or while the trip is still live. */
export function showLastReminded(remindedAt: string | Date, tripFinished: boolean, now: Date = new Date()): boolean {
  if (!tripFinished) return true
  return now.getTime() - new Date(remindedAt).getTime() <= LAST_REMINDED_RECENT_DAYS * 86_400_000
}

type LogRow = Pick<Notification, 'user_id' | 'kind' | 'entity_id'> & { sent_at?: string | null; channel?: string; status?: string | null }

/** Only emails that really went out count (a failed or skipped row is not a reminder). Rows from before the status column read as sent. */
function wentOut(n: Pick<LogRow, 'channel' | 'status'>): boolean {
  return wasSent({ status: (n.status ?? null) as 'sent' | null, channel: n.channel ?? 'email' })
}

/** Emails in the log that remind nobody of anything: a place offer, news, a notice of something done. (`digest` is the day's lock row.) */
const NOT_REMINDERS = new Set([
  DAILY_LOCK_KIND, 'waitlist_offer', 'group_update', 'decision', 'payment_paid_notice', 'payment_confirmed_notice', 'payment_retracted_notice',
  'payment_disputed_notice', 'receipt_table', 'receipt_result',
])

/** Latest reminder time per recipient, from the notifications log. */
export function lastRemindedByUser(notifications: ReadonlyArray<Pick<LogRow, 'user_id' | 'sent_at' | 'channel' | 'status'> & { kind?: string }>): Map<string, string> {
  const out = new Map<string, string>()
  for (const n of notifications) {
    if (!n.sent_at || !wentOut(n) || (n.kind && NOT_REMINDERS.has(n.kind))) continue
    const prev = out.get(n.user_id)
    if (!prev || new Date(n.sent_at).getTime() > new Date(prev).getTime()) out.set(n.user_id, n.sent_at)
  }
  return out
}

/**
 * People for whom auto-chase has sent `maxReminders`+ reminders about the
 * same thing (kind + entity) with no result: time for a personal nudge.
 * Only emails that went out count; the daily lock rows are not reminders.
 */
export function escalatedUserIds(notifications: ReadonlyArray<LogRow>, maxReminders = 3): Set<string> {
  const counts = new Map<string, { n: number; userId: string }>()
  for (const n of notifications) {
    if (n.kind === DAILY_LOCK_KIND || !wentOut(n)) continue
    const key = `${n.kind}:${n.entity_id ?? ''}:${n.user_id}`
    const e = counts.get(key)
    if (e) e.n += 1
    else counts.set(key, { n: 1, userId: n.user_id })
  }
  const out = new Set<string>()
  for (const c of counts.values()) if (c.n >= maxReminders) out.add(c.userId)
  return out
}

/** Upcoming (within the window) cancellation deadlines of live bookings. Trip-level info, not a to-do. */
export function upcomingCancellationDeadlines(
  bookings: ReadonlyArray<Booking>,
  now: number = Date.now(),
  windowMs: number = 7 * DAY_MS,
  zone: string = tripZone(null)
): Blocker[] {
  const out: Blocker[] = []
  for (const b of bookings) {
    if (b.status === 'cancelled' || !b.cancellation_deadline) continue
    const deadline = new Date(b.cancellation_deadline).getTime()
    if (deadline <= now || deadline - now > windowMs) continue
    out.push({
      kind: 'booking_cancellation_deadline',
      userId: b.booked_by,
      label: `Free cancellation on "${b.title}" ends soon`,
      detail: `Cancellation deadline ${formatDeadline(b.cancellation_deadline, zone, { now })}.`,
      entityId: b.id,
      deadline: b.cancellation_deadline,
      nudgeType: 'expiring_cancellation_window',
    })
  }
  return out
}

/** Legacy entry point: raw query data in, engine-backed board out (personal to-dos only). */
export function computeBlockers(input: ComputeBlockersInput): BlockersBoardData {
  const {
    participants,
    notifications,
    maxReminders = 3,
    now = Date.now(),
    bookingDeadlineWindowMs = 7 * DAY_MS,
    confirmationEnabled = true,
  } = input

  const trip: TripSnapshot['trip'] = input.trip ?? {
    id: '',
    name: '',
    status: 'confirming_participants',
    start_date: '2099-01-01',
    end_date: '2099-01-02',
    confirmation_enabled: confirmationEnabled,
    confirmation_deadline: null,
    base_currency: 'GBP',
  }
  const snapshot: TripSnapshot = {
    trip,
    participants,
    sections: input.sections,
    votes: input.votes,
    actions: input.actions ?? [],
    checklists: input.checklists ?? [],
    expenses: input.expenses,
    settlements: input.settlements,
    balances: input.balances,
    asks: input.asks,
    travelEvents: input.travelEvents ?? [],
    bookings: input.bookings,
  }
  // Personal to-dos only: this adapter feeds "who is holding things up", and
  // the organiser's own decide/book/setup to-dos are not anyone else's blocker.
  const waitingOn = computeWaitingOn(snapshot, new Date(now), { includeOrganiser: false })

  const lastReminded = lastRemindedByUser(notifications)
  const escalated = escalatedUserIds(notifications, maxReminders)
  const byId = new Map(participants.map((p) => [p.user_id, p]))

  const people: PersonBlockers[] = waitingOn.byPerson.map((wp) => {
    const p = byId.get(wp.userId)
    return {
      userId: wp.userId,
      name: p?.user?.full_name || wp.name,
      avatarUrl: p?.user?.avatar_url ?? null,
      avatarData: p?.user?.avatar_data ?? null,
      blockers: wp.todos.map(todoToBlocker),
      escalated: escalated.has(wp.userId),
      lastRemindedAt: lastReminded.get(wp.userId) ?? null,
    }
  })

  const bookingDeadlines = upcomingCancellationDeadlines(input.bookings, now, bookingDeadlineWindowMs, tripZone(input.trip))
  const todoCount = waitingOn.totalTodos
  return { people, bookingDeadlines, todoCount, totalCount: todoCount + bookingDeadlines.length }
}

// ---------------------------------------------------------------------------
// To-dos nobody is on: "Anyone" to-dos nobody has picked up, and to-dos assigned to someone who has left
// ---------------------------------------------------------------------------

/** How soon (in days) an unclaimed "Anyone" to-do shows up on the board. */
export const UNCLAIMED_SHOW_WITHIN_DAYS = 2

export interface ActionGapInput {
  id: string
  title: string
  assigned_to: string | null
  who_mode?: string | null
  deadline_kind: string
  due_date: string | null
  completed_at: string | null
}

export interface ActionGap {
  kind: 'up_for_grabs' | 'assignee_left'
  actionId: string
  title: string
  /** The date the to-do is due (YYYY-MM-DD), or null. */
  due: string | null
  overdue: boolean
}

/**
 * To-dos the board would otherwise miss. `today` is the trip's own date (tripToday); `tripStart` is used for "before the trip" deadlines.
 *  - up for grabs: an "Anyone" to-do with no one on it, due within 2 days or already overdue;
 *  - assignee left: assigned to someone who is no longer on the trip (removed, declined or cancelled). Shown whether or not it has a date.
 */
export function computeActionGaps(
  actions: ReadonlyArray<ActionGapInput>,
  people: ReadonlyArray<{ user_id: string; confirmation_status?: string | null }>,
  today: string,
  tripStart: string | null
): ActionGap[] {
  const onTrip = new Set(people.filter((p) => p.confirmation_status !== 'declined' && p.confirmation_status !== 'cancelled').map((p) => p.user_id))
  const out: ActionGap[] = []
  for (const a of actions) {
    if (a.completed_at) continue
    const due = a.deadline_kind === 'before_trip' ? tripStart : a.due_date
    const days = due ? diffDays(today, due) : null
    if (a.assigned_to) {
      if (!onTrip.has(a.assigned_to)) out.push({ kind: 'assignee_left', actionId: a.id, title: a.title, due, overdue: days !== null && days < 0 })
    } else if (a.who_mode === 'anyone' && days !== null && days <= UNCLAIMED_SHOW_WITHIN_DAYS) {
      out.push({ kind: 'up_for_grabs', actionId: a.id, title: a.title, due, overdue: days < 0 })
    }
  }
  return out.sort((x, y) => (x.due ?? '9999').localeCompare(y.due ?? '9999'))
}
