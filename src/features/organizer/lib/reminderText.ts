/**
 * The one reminder message a person sends to a friend: what they still owe on this trip, in their words, late things first. Pure. Never an id, never
 * "Everyone", never an amount of money.
 */
import { diffDays, isYmd, todayInZone } from '../../../lib/time'
import { tripLink } from '../../../lib/share/tripLinks'
import { shownTitle } from '../../actions/lib/todoText'
import type { Blocker } from './blockers'

/** At most this many lines; the rest are counted ("and 6 more here"). */
export const REMINDER_LINES = 4

export interface ReminderContext {
  firstName: string
  tripName: string
  tripId: string
  /** The date on the trip's calendar (YYYY-MM-DD) and the trip's clock, for "3 days late". */
  today: string
  zone: string
  origin?: string
}

const MONEY = /\s*(?:\(\s*)?(?:—\s*)?(?:[£$€¥]\s?\d[\d,.]*|\b[A-Z]{3}\s\d[\d,.]*)(?:\s*\))?/g
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

const clean = (text: string) => shownTitle(text).replace(UUID, '').replace(MONEY, '').replace(/\s{2,}/g, ' ').replace(/[\s.:—-]+$/u, '').trim()

/** What one thing is called in a message to the person who owes it. */
export function reminderWords(b: Blocker): string {
  const kind = b.todoKind
  if (kind === 'rsvp' || b.kind === 'pending_rsvp') return 'Say if you’re coming'
  if (kind === 'waitlist_offer' || b.kind === 'expiring_waitlist_offer') return 'Take up the free place, or pass'
  if (kind === 'travel' || b.kind === 'travel_details') return 'When you arrive'
  if (kind === 'pay') return 'Pay what you owe'
  if (kind === 'confirm_payment') return 'Confirm a payment you received'
  if (kind === 'respond_payment') return 'Reply about a payment that hasn’t arrived'
  if (b.kind === 'unconfirmed_settlement') return 'Sort out a payment'
  if (b.kind === 'unvoted_poll' || b.kind === 'unfilled_order') return `Answer: ${clean(b.label.replace(/^Answer:\s*/i, ''))}`
  return clean(b.label)
}

const isAnswer = (b: Blocker) => b.kind === 'unvoted_poll' || b.kind === 'unfilled_order'

/** The `?open=` value that opens this one thing, or the person's to-dos when there is none. */
export function reminderOpen(b: Blocker): string {
  const own = b.link?.match(/[?&]open=([^&]+)/)?.[1]
  if (own) return own
  if (isAnswer(b) && b.entityId) return `question:${b.entityId}`
  if (b.kind === 'pending_rsvp') return 'rsvp'
  if (b.kind === 'travel_details') return 'travel-details'
  return 'todos'
}

/** Whole days past its date on the trip's calendar; 0 when it has none or it is not past. */
export function daysLate(b: Blocker, today: string, zone: string): number {
  if (!b.deadline) return 0
  const day = isYmd(b.deadline) ? b.deadline : todayInZone(b.deadline, zone)
  return Math.max(0, diffDays(day, today) ?? 0)
}

const late = (days: number) => (days > 0 ? ` (${days} ${days === 1 ? 'day' : 'days'} late)` : '')

interface Line {
  words: string
  days: number
  due: string
  /** How many of the person's things this line stands for. */
  count: number
}

export function reminderMessage(items: ReadonlyArray<Blocker>, ctx: ReminderContext): string {
  const hello = `Hi ${ctx.firstName},`
  if (items.length === 1) {
    const only = items[0]
    return `${hello} one thing for ${ctx.tripName} when you have five minutes: ${reminderWords(only)}${late(daysLate(only, ctx.today, ctx.zone))}. ${tripLink(ctx.tripId, reminderOpen(only), ctx.origin)}`
  }
  const answers = items.filter(isAnswer)
  const lines: Line[] = []
  const add = (words: string, days: number, due: string, count: number) => {
    const same = lines.find((l) => l.words === words)
    if (same) {
      same.count += count
      same.days = Math.max(same.days, days)
      if (due < same.due) same.due = due
    } else lines.push({ words, days, due, count })
  }
  if (answers.length > 1) {
    add(
      `Answer ${answers.length} questions`,
      Math.max(...answers.map((a) => daysLate(a, ctx.today, ctx.zone))),
      answers.map((a) => a.deadline ?? '9999').sort()[0],
      answers.length
    )
  }
  for (const b of items) {
    if (answers.length > 1 && isAnswer(b)) continue
    add(reminderWords(b), daysLate(b, ctx.today, ctx.zone), b.deadline ?? '9999', 1)
  }
  lines.sort((a, b) => b.days - a.days || a.due.localeCompare(b.due))
  const shown = lines.slice(0, REMINDER_LINES)
  const more = items.length - shown.reduce((n, l) => n + l.count, 0)
  const link = tripLink(ctx.tripId, 'todos', ctx.origin)
  return [
    `${hello} a few things for ${ctx.tripName} when you have five minutes:`,
    ...shown.map((l) => `• ${l.words}${late(l.days)}`),
    more > 0 ? `and ${more} more here: ${link}` : `All here: ${link}`,
  ].join('\n')
}

/** "Priya, Elif and Tom" */
export function nameList(names: ReadonlyArray<string>): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** One message about one thing, to everybody who still owes it. */
export function everybodyMessage(names: ReadonlyArray<string>, title: string, link: string, ctx: Pick<ReminderContext, 'tripId' | 'origin'>): string {
  const what = clean(title).replace(/^(Your|Add|Answer|Pay|Say|Bring|Book|Confirm|Send|Take|Check|When|Fill|Are)\b/, (w) => w.toLowerCase())
  const open = link.match(/[?&]open=([^&]+)/)?.[1] ?? 'todos'
  return `Still waiting on ${nameList(names)} for: ${what}. ${tripLink(ctx.tripId, open, ctx.origin)}`
}
