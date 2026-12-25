/**
 * The messages a person sends to a friend or to the group, in the sender's own words (review 141 section 5). Pure. Never an id, never an amount,
 * nobody named for not having done something, no lateness, no private title, and the trip's plain link alone on the last line.
 */
import { diffDays, isYmd, todayInZone } from '../../../lib/time'
import { formatDay } from '../../../lib/time/format'
import { tripLink } from '../../../lib/share/tripLinks'
import { isPrivateTitle } from '../../../lib/share/privateTitle'
import { shownTitle } from '../../actions/lib/todoText'
import type { TodoKind } from '../../../lib/todos/types'
import type { Blocker } from './blockers'

/** At most this many named bullets; the rest are counted ("and 6 more"). */
export const REMINDER_LINES = 4

export interface MessageContext {
  tripName: string
  tripId: string
  /** The trip's saved codes and references (`useTripSecrets`): a title holding one is never repeated. */
  secrets?: ReadonlyArray<string | null | undefined>
  /** Expense id -> what the receipt is called, so a claim to-do worded with a name in it is never repeated. */
  receiptNames?: ReadonlyMap<string, string>
  origin?: string
}

export interface ReminderContext extends MessageContext {
  firstName: string
  /** The date on the trip's calendar (YYYY-MM-DD) and the trip's clock: a day still ahead is said, a day gone by is not. */
  today: string
  zone: string
  /** True only when the one thing in the message is the only thing this person has left. */
  onlyThing?: boolean
}

const MONEY = /\s*(?:\(\s*)?(?:—\s*)?(?:[£$€¥]\s?\d[\d,.]*|\b[A-Z]{3}\s\d[\d,.]*)(?:\s*\))?/g
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
/** Lower-cased after a colon only when the title starts with one of these: "Japan Rail pass" keeps its capital. */
const VERB = /^(Add|Answer|Are|Ask|Bring|Book|Buy|Check|Choose|Confirm|Fill|Get|Pack|Pay|Pick|Print|Say|Send|Sort|Take|Tell|Look|Settle|When|Your)\b/

const clean = (text: string) => shownTitle(text).replace(UUID, '').replace(MONEY, '').replace(/\s{2,}/g, ' ').replace(/[\s.:—-]+$/u, '').trim()
const lower = (s: string) => s.replace(VERB, (w) => w.toLowerCase())
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The receipt's name in a "what you had on …" to-do; null for any other wording. */
function receiptName(title: string, entityId: string | undefined, ctx: Pick<MessageContext, 'receiptNames'>): string | null {
  const known = entityId ? ctx.receiptNames?.get(entityId) : undefined
  if (known) return known
  const said = title.match(/what you had on (.+?)(?:\s*\([^()]*\))?$/i)?.[1]
  return said ? clean(said) : null
}

interface Words {
  /** As said after a colon: a fixed wording starts small. */
  words: string
  private: boolean
}

const PERSONAL: Words = { words: '', private: true }
const fixed = (words: string): Words => ({ words, private: false })

const isAnswer = (b: Blocker) => b.kind === 'unvoted_poll' || b.kind === 'unfilled_order'

/** What one thing is called in a message to the person who owes it. */
function thingWords(b: Blocker, ctx: MessageContext): Words {
  const kind = b.todoKind
  if (kind === 'rsvp' || b.kind === 'pending_rsvp') return fixed('say if you’re coming')
  if (kind === 'waitlist_offer' || b.kind === 'expiring_waitlist_offer') return fixed("say if you'd like the free place")
  if (kind === 'travel' || b.kind === 'travel_details') return fixed('add when you arrive and leave')
  if (kind === 'pay') return fixed('settle up your part')
  if (kind === 'confirm_payment') return fixed('say if a payment to you has arrived')
  if (kind === 'respond_payment') return fixed("look at a payment that hasn't arrived")
  if (b.kind === 'unconfirmed_settlement') return fixed('look at a payment')
  const secret = (title: string) => isPrivateTitle(title, ctx.secrets)
  if (isAnswer(b)) {
    const question = clean(b.label.replace(/^Answer:\s*/i, ''))
    return secret(question) ? PERSONAL : fixed(`answer "${question}"`)
  }
  if (kind === 'claim' || b.kind === 'unclaimed_items') {
    const name = receiptName(b.label, b.entityId, ctx)
    if (name) return secret(name) ? PERSONAL : fixed(`pick what you had on ${name}`)
    // "Check what Olivia put you down for": another person's name is never repeated.
    if (/put you down/i.test(b.label)) return fixed('pick what you had')
  }
  return secret(b.label) ? PERSONAL : fixed(lower(clean(b.label)))
}

/** The day still ahead (or today) for this thing, or ''. */
function dayAhead(b: Blocker, ctx: ReminderContext): string {
  if (!b.deadline) return ''
  const day = isYmd(b.deadline) ? b.deadline : todayInZone(b.deadline, ctx.zone)
  return (diffDays(ctx.today, day) ?? -1) >= 0 ? day : ''
}
const by = (day: string) => (day ? ` by ${formatDay(day)}` : '')

interface Line {
  words: string
  day: string
  /** How many of the person's things this line stands for. */
  count: number
}

export function reminderMessage(items: ReadonlyArray<Blocker>, ctx: ReminderContext): string {
  const hello = `Hi ${ctx.firstName},`
  const link = tripLink(ctx.tripId, undefined, ctx.origin)
  if (items.length === 1) {
    const only = thingWords(items[0], ctx)
    const what = ctx.onlyThing ? 'one thing left' : 'something'
    if (only.private) {
      return `${hello} there's ${what} on your list for ${ctx.tripName}, when you have a minute. It's a personal one, so it's best done in the app rather than here.\n${link}`
    }
    return `${hello} there's ${what} ${ctx.onlyThing ? '' : 'on your list '}for ${ctx.tripName}, when you have a minute: ${only.words}${by(dayAhead(items[0], ctx))}.\n${link}`
  }

  const answers = items.filter(isAnswer)
  const lines: Line[] = []
  let privately = 0
  const add = (words: string, day: string, count: number) => {
    const same = lines.find((l) => l.words === words)
    if (!same) return void lines.push({ words, day, count })
    same.count += count
    if (day && (!same.day || day < same.day)) same.day = day
  }
  for (const b of items) {
    if (answers.length > 1 && isAnswer(b)) {
      if (b === answers[0]) add(`Answer ${answers.length} questions`, answers.map((a) => dayAhead(a, ctx)).filter(Boolean).sort()[0] ?? '', answers.length)
      continue
    }
    const said = thingWords(b, ctx)
    if (said.private) privately++
    else add(capital(said.words), dayAhead(b, ctx), 1)
  }
  // Days still ahead first, soonest first; the rest keep the list's order.
  lines.sort((a, b) => (a.day || '9999').localeCompare(b.day || '9999'))
  const shown = lines.slice(0, REMINDER_LINES)
  const more = lines.slice(REMINDER_LINES).reduce((n, l) => n + l.count, 0)
  return [
    `${hello} a few things left for ${ctx.tripName}, when you have a minute:`,
    ...shown.map((l) => `• ${l.words}${by(l.day)}`),
    ...(privately === 1 ? ["• One thing that's best done in the app"] : privately > 1 ? [`• ${privately} things that are best done in the app`] : []),
    ...(more > 0 ? [`• and ${more} more`] : []),
    "They're all on your list here:",
    link,
  ].join('\n')
}

/** "Priya, Elif and Tom" */
export function nameList(names: ReadonlyArray<string>): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

const OWN_LIST = "Your own list is in the app, so you can see if there's anything left for you."
const PRIVATE_ON_IT = "There's one thing on it that's best done in the app rather than here."

/**
 * One message to the group about one thing. It names nobody. Null where there is no group message to send: a payment that has not arrived, a
 * place on offer and the organisers' own jobs are each one person's business.
 */
export function groupMessage(item: { kind: TodoKind; title: string; entityId?: string }, ctx: MessageContext & { repliesOn: boolean }): string | null {
  const secret = (title: string) => isPrivateTitle(title, ctx.secrets)
  const link = tripLink(ctx.tripId, undefined, ctx.origin)
  let ask: string | null = null
  let second = OWN_LIST
  const personal = () => {
    second = PRIVATE_ON_IT
    return 'have a look at your list'
  }
  let going = false
  if (item.kind === 'rsvp') {
    return `Hi all, if you haven't already, could you say if you're coming to ${ctx.tripName} when you get a minute? ${OWN_LIST}\n${link}`
  } else if (item.kind === 'answer') {
    const question = clean(item.title)
    ask = secret(question) ? personal() : `answer "${question}"`
  } else if (item.kind === 'travel') {
    ask = 'add when you arrive and leave'
    going = true
  } else if (item.kind === 'task') {
    ask = secret(item.title) ? personal() : `have a look at this one: ${clean(item.title)}`
    going = true
  } else if (item.kind === 'pay') {
    ask = "settle up what's left"
  } else if (item.kind === 'confirm_payment') {
    ask = 'check if a payment to you has arrived'
  } else if (item.kind === 'claim') {
    const name = receiptName(item.title, item.entityId, ctx)
    ask = !name ? 'pick what you had' : secret(name) ? personal() : `pick what you had on ${name}`
  }
  if (!ask) return null
  return going && ctx.repliesOn
    ? `Hi all, if you're coming to ${ctx.tripName} and haven't already, could you ${ask} when you get a minute? ${second}\n${link}`
    : `Hi all, if you haven't already, could you ${ask} for ${ctx.tripName} when you get a minute? ${second}\n${link}`
}
