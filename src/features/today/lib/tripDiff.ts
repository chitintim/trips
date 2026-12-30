/**
 * "New since …" on Today (P18). The activity log does not record a moved event or changed dates, so this compares: a small picture of the trip as this phone
 * last showed it against the trip now. Pure (no React, no storage). Every line is worded as a fact, never as "somebody changed it": a change made on the
 * person's other device cannot be told apart.
 */
import { resolveWinner } from '../../decisions/lib/resolveDecision'
import { answerVotesForAll } from '../../decisions/lib/autoDecide'
import { isPersonalOrderSection } from '../../decisions/lib/decisionShapes'
import { composePlanItems } from '../../plan/lib/planItems'
import { computeBalances } from '../../expenses/lib/balances'
import { personNames } from '../../people/lib/personName'
import { fromMinorUnits } from '../../../lib/money/minorUnits'
import { formatMoney } from '../../../lib/money/format'
import { addDays, formatDateRange, formatDay, formatTime } from '../../../lib/time'
import type { Trip, TripNoteWithUser, TimelineEvent } from '../../../types'
import type { ParticipantWithUser } from '../../../lib/queries/useTrip'
import type { SectionWithOptions, OptionVote } from '../../../lib/queries/usePlanning'
import type { Booking } from '../../../lib/queries/useBookings'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { Settlement } from '../../../lib/queries/useSettlements'

/** A picture of another version is thrown away, never compared. */
export const PICTURE_VERSION = 1
/** Back sooner than this is the same visit: nothing is listed. */
export const NEW_AFTER_MS = 30 * 60 * 1000

export interface SeenItem {
  title: string
  day: string | null
  time: string | null
  optionId: string | null
}
export interface SeenDecision {
  winner: string
  winnerTitle: string
  title: string
}
export interface SeenExpense {
  title: string
  /** My part in minor units of the trip's currency. */
  part: number
}
export interface SeenPayment {
  status: string
  disputed: boolean
  from: string
  to: string
  amount: number
  currency: string
  /** The other person's first name. */
  name: string
}

/** Every part is a record by id, so that one change can be laid over a stored picture without touching the rest. */
export interface TripPictureParts {
  dates: Record<string, { start: string; end: string }>
  items: Record<string, SeenItem>
  decided: Record<string, SeenDecision>
  expenses: Record<string, SeenExpense>
  payments: Record<string, SeenPayment>
  notes: Record<string, { author: string; name: string }>
  /** user id -> first name. */
  going: Record<string, string>
}

export interface TripPicture {
  v: number
  /** Parts are compared only between pictures that counted the same way. */
  currency: string
  tracking: boolean
  parts: TripPictureParts
}

export interface PictureInputs {
  userId: string
  trip?: Trip | null
  participants?: ParticipantWithUser[]
  sections?: SectionWithOptions[]
  votes?: OptionVote[]
  events?: TimelineEvent[]
  bookings?: Booking[]
  expenses?: ExpenseWithDetails[]
  settlements?: Settlement[]
  notes?: TripNoteWithUser[]
}

/** Only the parts whose data is there: a part that has not loaded is absent, never empty. */
export function buildParts(input: PictureInputs): Partial<TripPictureParts> {
  const { userId, trip, participants, sections, votes, events, bookings, expenses, settlements, notes } = input
  const parts: Partial<TripPictureParts> = {}
  const names = participants ? personNames(participants.map((p) => ({ ...p.user, id: p.user_id }))) : null
  const nameOf = (id: string) => names?.get(id) || 'Someone'

  if (trip) parts.dates = { trip: { start: trip.start_date, end: trip.end_date } }

  if (trip && participants && sections && votes && events && bookings) {
    const items: TripPictureParts['items'] = {}
    const composed = composePlanItems({ events, sections, votes, bookings, confirmedCount: 1, currentUserId: userId, trip, participants }).items
    for (const i of composed) {
      if (i.stage !== 'decided' && i.stage !== 'booked') continue
      items[i.id] = { title: i.title, day: i.date, time: i.allDay ? null : i.startTime?.slice(0, 5) || null, optionId: i.optionId }
    }
    parts.items = items
  }

  if (participants && sections && votes) {
    const counted = answerVotesForAll(sections, votes, participants) as typeof votes
    const decided: TripPictureParts['decided'] = {}
    for (const s of sections) {
      if (s.status !== 'completed' || isPersonalOrderSection(s.metadata)) continue
      const winner = resolveWinner(s, counted).optionId
      const option = s.options.find((o) => o.id === winner)
      if (option) decided[s.id] = { winner: option.id, winnerTitle: option.title, title: s.title }
    }
    parts.decided = decided
  }

  if (trip && participants && expenses) {
    const base = trip.base_currency || 'GBP'
    const ids = [...new Set([...participants.map((p) => p.user_id), userId])]
    const out: TripPictureParts['expenses'] = {}
    for (const e of expenses) {
      const mine = computeBalances([e], [], ids, base).balances.find((b) => b.userId === userId)?.totalOwedMinor ?? 0
      out[e.id] = { title: (e.description ?? '').trim() || 'Expense', part: mine }
    }
    parts.expenses = out
  }

  if (participants && settlements) {
    const out: TripPictureParts['payments'] = {}
    for (const s of settlements) {
      if (s.from_user_id !== userId && s.to_user_id !== userId) continue
      out[s.id] = {
        status: s.status ?? 'suggested',
        disputed: s.status === 'marked_paid' && !!s.receipt_disputed_at,
        from: s.from_user_id,
        to: s.to_user_id,
        amount: s.amount,
        currency: s.currency || trip?.base_currency || 'GBP',
        name: nameOf(s.from_user_id === userId ? s.to_user_id : s.from_user_id),
      }
    }
    parts.payments = out
  }

  if (participants && notes) {
    const out: TripPictureParts['notes'] = {}
    for (const n of notes) out[n.id] = { author: n.user_id, name: names?.get(n.user_id) || n.user?.full_name?.split(' ')[0] || 'Someone' }
    parts.notes = out
  }

  if (trip && participants) {
    const tracking = trip.confirmation_enabled === true
    const going: Record<string, string> = {}
    for (const p of participants) {
      const status = p.confirmation_status ?? 'pending'
      const counts = tracking ? status === 'confirmed' : status !== 'declined' && status !== 'cancelled' && status !== 'waitlist'
      if (counts && p.active !== false) going[p.user_id] = nameOf(p.user_id)
    }
    parts.going = going
  }

  return parts
}

const PART_NAMES = ['dates', 'items', 'decided', 'expenses', 'payments', 'notes', 'going'] as const

/** The whole picture, or null while any part is missing. */
export function buildPicture(input: PictureInputs): TripPicture | null {
  const parts = buildParts(input)
  if (!input.trip || PART_NAMES.some((n) => !parts[n])) return null
  return { v: PICTURE_VERSION, currency: input.trip.base_currency || 'GBP', tracking: input.trip.confirmation_enabled === true, parts: parts as TripPictureParts }
}

/**
 * Lay what the person just did on this phone over a stored picture: every entry that differs between `before` and `after` takes its value from `after`.
 * Everything else in `picture` stays as it was, so what other people did is still listed.
 */
export function applyOwnChange(picture: TripPicture, before: Partial<TripPictureParts>, after: Partial<TripPictureParts>): TripPicture {
  const parts = { ...picture.parts } as Record<string, Record<string, unknown>>
  for (const name of PART_NAMES) {
    const was = before[name] as Record<string, unknown> | undefined
    const is = after[name] as Record<string, unknown> | undefined
    if (!was || !is) continue
    let next: Record<string, unknown> | null = null
    for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
      if (JSON.stringify(was[key]) === JSON.stringify(is[key])) continue
      next ??= { ...parts[name] }
      if (is[key] === undefined) delete next[key]
      else next[key] = is[key]
    }
    if (next) parts[name] = next
  }
  return { ...picture, parts: parts as unknown as TripPictureParts }
}

/** Where a row leads. */
export type ChangeTarget =
  | { kind: 'item'; id: string }
  | { kind: 'question'; id: string }
  | { kind: 'expense'; id: string }
  | { kind: 'payment'; id: string }
  | { kind: 'note'; id: string }
  | { kind: 'plan' }
  | { kind: 'money' }
  | { kind: 'people' }

export interface Change {
  key: string
  text: string
  open: ChangeTarget
  /** Touches today or tomorrow: listed first. */
  soon: boolean
  money: boolean
}

function itemLine(was: SeenItem, is: SeenItem): string | null {
  const renamed = was.title !== is.title
  const dayMoved = was.day !== is.day
  const timeMoved = was.time !== is.time
  if (!dayMoved && !timeMoved) return renamed ? `${was.title} is now called ${is.title}` : null
  if (dayMoved && !is.day) return `${is.title} has no date now (was ${formatDay(was.day)})`
  if (dayMoved) {
    const now = [formatDay(is.day), formatTime(is.time)].filter(Boolean).join(', ')
    const before = [formatDay(was.day), formatTime(was.time)].filter(Boolean).join(', ')
    return before ? `${is.title} is now ${now} (was ${before})` : `${is.title} is now ${now}`
  }
  if (!is.time) return `${is.title} has no time now (was ${formatTime(was.time)})`
  return was.time ? `${is.title} is now ${formatTime(is.time)} (was ${formatTime(was.time)})` : `${is.title} is now at ${formatTime(is.time)}`
}

/** "31 Jan – 7 Feb", with the years only when they are needed to tell the two ranges apart. */
function movedLine(was: { start: string; end: string }, is: { start: string; end: string }): string {
  const years = new Set([was.start, was.end, is.start, is.end].map((d) => d.slice(0, 4)))
  const range = (r: { start: string; end: string }) => {
    const text = formatDateRange(r.start, r.end)
    return years.size === 1 ? text.replace(/ \d{4}$/, '') : text
  }
  return `The trip moved to ${range(is)} (was ${range(was)})`
}

export function diffPictures(was: TripPicture, is: TripPicture, ctx: { userId: string; today: string }): Change[] {
  if (was.v !== is.v) return []
  const out: Change[] = []
  const tomorrow = addDays(ctx.today, 1)
  const soon = (...days: Array<string | null | undefined>) => days.some((d) => d === ctx.today || d === tomorrow)
  const add = (key: string, text: string, open: ChangeTarget, flags: { soon?: boolean; money?: boolean } = {}) =>
    out.push({ key, text, open, soon: !!flags.soon, money: !!flags.money })
  const a = was.parts
  const b = is.parts

  const oldDates = a.dates.trip
  const newDates = b.dates.trip
  if (oldDates && newDates && (oldDates.start !== newDates.start || oldDates.end !== newDates.end)) {
    add('dates', movedLine(oldDates, newDates), { kind: 'plan' }, { soon: soon(newDates.start, oldDates.start) })
  }

  const newlyDecided = new Set<string>()
  for (const [id, d] of Object.entries(b.decided)) {
    if (a.decided[id]?.winner === d.winner) continue
    newlyDecided.add(d.winner)
    add(`decided:${id}`, `Decided: ${d.winnerTitle} for ${d.title}`, { kind: 'question', id })
  }

  // A decided option that was put on the plan changes its id (the option becomes a plan entry): the same thing, not one removed and one new.
  const gone = Object.keys(a.items).filter((id) => !b.items[id])
  const arrived = Object.keys(b.items).filter((id) => !a.items[id])
  const pairs: Array<[string, string]> = Object.keys(b.items).filter((id) => a.items[id]).map((id) => [id, id])
  for (const id of [...arrived]) {
    const item = b.items[id]
    const from = gone.findIndex((g) => (item.optionId && a.items[g].optionId === item.optionId) || a.items[g].title === item.title)
    if (from < 0) continue
    pairs.push([gone[from], id])
    gone.splice(from, 1)
    arrived.splice(arrived.indexOf(id), 1)
  }
  for (const [from, to] of pairs) {
    const text = itemLine(a.items[from], b.items[to])
    if (text) add(`item:${to}`, text, { kind: 'item', id: to }, { soon: soon(a.items[from].day, b.items[to].day) })
  }
  for (const id of arrived) {
    const item = b.items[id]
    if (item.optionId && newlyDecided.has(item.optionId)) continue
    const when = [formatDay(item.day), formatTime(item.time)].filter(Boolean).join(', ')
    add(`item:${id}`, `${item.title} is on the plan${when ? `, ${when}` : ''}`, { kind: 'item', id }, { soon: soon(item.day) })
  }
  for (const id of gone) add(`gone:${id}`, `${a.items[id].title} is off the plan`, { kind: 'plan' }, { soon: soon(a.items[id].day) })

  if (was.currency === is.currency) {
    const money = (minor: number) => formatMoney(fromMinorUnits(minor, is.currency), is.currency, { mode: 'exact' })
    const added = Object.keys(b.expenses).filter((id) => !a.expenses[id])
    if (added.length > 0) {
      const part = added.reduce((sum, id) => sum + b.expenses[id].part, 0)
      const count = `${added.length} new ${added.length === 1 ? 'expense' : 'expenses'}`
      add('expenses:new', `${count}. ${part > 0 ? `Your part: ${money(part)}` : 'You have no part in them'}`.replace(/(1 new expense\. You have no part in )them/, '$1it'), added.length === 1 ? { kind: 'expense', id: added[0] } : { kind: 'money' }, { money: true })
    }
    for (const [id, e] of Object.entries(b.expenses)) {
      const old = a.expenses[id]
      if (!old || old.part === e.part) continue
      add(`expense:${id}`, `Your part of ${e.title} went ${e.part > old.part ? 'up' : 'down'} by ${money(Math.abs(e.part - old.part))}`, { kind: 'expense', id }, { money: true })
    }
    for (const [id, old] of Object.entries(a.expenses)) {
      if (b.expenses[id] || old.part === 0) continue
      add(`expense:${id}`, `${old.title} was deleted. Your part was ${money(old.part)}`, { kind: 'money' }, { money: true })
    }
  }

  for (const [id, p] of Object.entries(b.payments)) {
    const old = a.payments[id]
    if (old && old.status === p.status && old.disputed === p.disputed && old.amount === p.amount) continue
    const amount = formatMoney(p.amount, p.currency, { mode: 'exact' })
    const toMe = p.to === ctx.userId
    let text: string | null = null
    if (p.status === 'marked_paid' && p.disputed) text = toMe ? null : `${p.name} says your ${amount} hasn't arrived`
    else if (p.status === 'marked_paid') text = toMe ? `${p.name} says they sent you ${amount}` : `Your ${amount} to ${p.name} is recorded, not confirmed yet`
    else if (p.status === 'confirmed') text = toMe ? `${amount} from ${p.name} is marked received` : `Your ${amount} to ${p.name} is marked received`
    else if (old && old.status !== 'suggested') text = toMe ? `${amount} from ${p.name} is no longer recorded as sent` : `Your ${amount} to ${p.name} is no longer recorded as sent`
    if (text) add(`payment:${id}`, text, { kind: 'payment', id }, { money: true })
  }
  for (const [id, old] of Object.entries(a.payments)) {
    if (b.payments[id] || old.status === 'suggested') continue
    const amount = formatMoney(old.amount, old.currency, { mode: 'exact' })
    add(`payment:${id}`, old.to === ctx.userId ? `The ${amount} from ${old.name} was removed` : `Your ${amount} to ${old.name} was removed`, { kind: 'money' }, { money: true })
  }

  if (was.tracking === is.tracking) {
    for (const [id, name] of Object.entries(b.going)) if (!a.going[id] && id !== ctx.userId) add(`going:${id}`, `${name} is going`, { kind: 'people' })
    for (const [id, name] of Object.entries(a.going)) if (!b.going[id] && id !== ctx.userId) add(`going:${id}`, `${name} is no longer going`, { kind: 'people' })
  }

  for (const [id, n] of Object.entries(b.notes)) if (!a.notes[id]) add(`note:${id}`, `New note from ${n.name}`, { kind: 'note', id })

  // Today and tomorrow first, then money, then the rest; otherwise the order above.
  const rank = (c: Change) => (c.soon ? 0 : c.money ? 1 : 2)
  return out.sort((x, y) => rank(x) - rank(y))
}
