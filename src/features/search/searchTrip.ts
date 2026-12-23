/**
 * Search over what the app has already read for a trip: nothing is fetched and nothing is sent. Case and accents are ignored; every word
 * typed must be somewhere in the thing; a word that starts a word ranks first, then the date nearest today.
 */
import type { Booking } from '../../lib/queries/useBookings'
import type { SectionWithOptions } from '../../lib/queries/usePlanning'
import type { Place } from '../../lib/queries/usePlaces'
import type { ExpenseWithDetails } from '../../lib/queries/useExpenses'
import type { ParticipantWithUser } from '../../lib/queries/useTrip'
import type { ActionWithCompletions } from '../../lib/queries/useActions'
import type { ChecklistItem } from '../../lib/queries/useChecklists'
import type { Essential } from '../../lib/queries/useEssentials'
import type { TimelineEvent, TripNoteWithUser } from '../../types'
import { isIdeasBucket } from '../../lib/ideasBucket'
import { formatDateShort } from '../../lib/time/format'
import { diffDays } from '../../lib/time/ymd'
import { personName } from '../people/lib/personName'

export interface SearchData {
  events?: ReadonlyArray<TimelineEvent>
  sections?: ReadonlyArray<SectionWithOptions>
  bookings?: ReadonlyArray<Booking>
  places?: ReadonlyArray<Place>
  expenses?: ReadonlyArray<ExpenseWithDetails>
  participants?: ReadonlyArray<ParticipantWithUser>
  notes?: ReadonlyArray<TripNoteWithUser>
  actions?: ReadonlyArray<ActionWithCompletions>
  checklists?: ReadonlyArray<ChecklistItem>
  essentials?: ReadonlyArray<Essential>
  /** The trip's own date, YYYY-MM-DD: "nearest" is measured from it. */
  today: string
}

/** The groups, in the order they are shown. */
export const SEARCH_GROUPS = ['plan', 'questions', 'bookings', 'places', 'expenses', 'people', 'notes', 'todos', 'essentials'] as const
export type SearchGroup = (typeof SEARCH_GROUPS)[number]

export const GROUP_TITLES: Record<SearchGroup, string> = {
  plan: 'Plan',
  questions: 'Questions',
  bookings: 'Bookings',
  places: 'Places',
  expenses: 'Expenses',
  people: 'People',
  notes: 'Notes',
  todos: 'To-dos',
  essentials: 'Essentials',
}

/** Where a tap goes: an `?open=` value, an expense, or a space (with a note to bring into view). */
export type SearchTarget = { open: string } | { expense: string } | { space: 'people' | 'today'; notes?: boolean }

export interface SearchResult {
  /** Stable across visits, for the recently opened list. */
  key: string
  group: SearchGroup
  title: string
  meta: string
  /** Nothing to open: the row is read, or copied from. */
  target: SearchTarget | null
  copy?: { text: string; what: string }
}

interface Entry extends SearchResult {
  date: string | null
  /** Everything a word may be found in. */
  fields: string[]
  /** Fields the row does not otherwise show: one that matched is added to the second line. */
  hidden?: (string | null | undefined)[]
}

/** Anything but plain keyboard characters and line breaks, which need no unpicking. */
const BEYOND_ASCII = /[^\t\n\r -~]/
const plainText = (text: string) => (BEYOND_ASCII.test(text) ? text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFC') : text).toLowerCase()

/** Lower case without accents, one character at a time so that a match can be put back on the original text (marking only: searching uses `plainText`). */
export function fold(text: string): { folded: string; from: number[] } {
  let folded = ''
  const from: number[] = []
  let at = 0
  for (const ch of text) {
    const plain = plainText(ch)
    for (let i = 0; i < plain.length; i++) from.push(at)
    folded += plain
    at += ch.length
  }
  from.push(at)
  return { folded, from }
}

export const queryWords = (query: string): string[] => plainText(query).split(/\s+/).filter(Boolean)

const BEFORE_A_WORD = /[^\p{L}\p{N}]/u
function startsAWord(haystack: string, word: string): boolean {
  for (let i = haystack.indexOf(word); i >= 0; i = haystack.indexOf(word, i + 1)) {
    if (i === 0 || BEFORE_A_WORD.test(haystack[i - 1])) return true
  }
  return false
}

export interface TextPart {
  text: string
  match: boolean
}

/** `text` cut into the parts that matched a word and the parts that did not. */
export function matchParts(text: string, words: ReadonlyArray<string>): TextPart[] {
  const { folded, from } = fold(text)
  const hit = new Array<boolean>(text.length).fill(false)
  for (const word of words) {
    for (let i = folded.indexOf(word); i >= 0; i = folded.indexOf(word, i + word.length)) {
      const end = from[i + word.length]
      for (let j = from[i]; j < Math.max(end, from[i] + 1); j++) hit[j] = true
    }
  }
  const parts: TextPart[] = []
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1]
    if (last && last.match === hit[i]) last.text += text[i]
    else parts.push({ text: text[i], match: hit[i] })
  }
  return parts
}

const join = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
const day = (date: string | null) => (date ? formatDateShort(date) : null)
const lines = (text: string) => text.split('\n').map((l) => l.replace(/^[#>\-*\s]+/, '').trim()).filter(Boolean)

/** Everything on the trip that can be found, as rows. */
export function searchEntries(data: SearchData): Entry[] {
  const { events = [], sections = [], bookings = [], places = [], expenses = [], participants = [], notes = [], actions = [], checklists = [], essentials = [] } = data
  const out: Entry[] = []
  const add = (e: Omit<Entry, 'fields' | 'meta'> & { fields?: (string | null | undefined)[]; meta: (string | null | undefined | false)[] }) =>
    out.push({ ...e, meta: join(...e.meta), fields: [e.title, ...(e.fields ?? []), ...(e.hidden ?? [])].filter((f): f is string => !!f) })

  const options = sections.flatMap((s) => s.options.map((o) => ({ option: o, section: s })))
  const optionById = new Map(options.map((o) => [o.option.id, o]))
  const eventById = new Map(events.map((e) => [e.id, e]))
  const eventOfOption = new Map(events.filter((e) => e.source_option_id).map((e) => [e.source_option_id as string, e]))

  for (const e of events) {
    const from = e.source_option_id ? optionById.get(e.source_option_id)?.option : undefined
    add({ key: `plan:${e.id}`, group: 'plan', title: e.title, date: e.event_date, meta: ['Plan', day(e.event_date)], hidden: [e.location, e.description, from?.title, from?.description], target: { open: `item:${e.id}` } })
  }

  for (const s of sections) {
    const ideas = isIdeasBucket(s)
    if (!ideas) {
      add({ key: `question:${s.id}`, group: 'questions', title: s.title, date: null, meta: ['Question', s.status === 'completed' ? 'Decided' : 'Open'], target: { open: `question:${s.id}` } })
    }
    for (const o of s.options) {
      if (o.status === 'cancelled' || eventOfOption.has(o.id)) continue
      add({
        key: `option:${o.id}`,
        group: 'questions',
        title: o.title,
        date: null,
        meta: ideas ? ['Idea'] : ['Option', s.title],
        hidden: [o.description],
        target: { open: ideas ? `item:${o.id}` : `question:${s.id}` },
      })
    }
  }

  for (const b of bookings) {
    const event = (b.timeline_event_id ? eventById.get(b.timeline_event_id) : undefined) ?? (b.option_id ? eventOfOption.get(b.option_id) : undefined)
    const item = event?.id ?? (b.option_id && optionById.has(b.option_id) ? b.option_id : null)
    const date = b.booking_date ?? event?.event_date ?? null
    const ref = b.confirmation_ref?.trim()
    add({
      key: `booking:${b.id}`,
      group: 'bookings',
      title: b.title,
      date,
      meta: ['Booking', b.status === 'cancelled' && 'Cancelled', ref, day(date)],
      fields: [ref],
      hidden: [b.vendor, b.notes],
      target: item ? { open: `item:${item}` } : null,
      copy: !item && ref ? { text: ref, what: `reference for ${b.title}` } : undefined,
    })
  }

  for (const p of places) {
    const event = events.find((e) => e.place_id === p.id)
    const item = event?.id ?? options.find((o) => o.option.place_id === p.id && o.option.status !== 'cancelled')?.option.id
    add({
      key: `place:${p.id}`,
      group: 'places',
      title: p.name,
      date: event?.event_date ?? null,
      meta: ['Place', p.address],
      fields: [p.address],
      target: item ? { open: `item:${item}` } : null,
      copy: !item && p.address ? { text: p.address, what: `address of ${p.name}` } : undefined,
    })
  }

  for (const x of expenses) {
    const payer = x.payer ? personName(x.payer, { fallback: 'Someone' }) : null
    const date = x.payment_date?.slice(0, 10) ?? null
    const shop = x.vendor_name && x.vendor_name !== x.description ? x.vendor_name : null
    add({ key: `expense:${x.id}`, group: 'expenses', title: x.description, date, meta: ['Expense', shop, payer && `Paid by ${payer}`, day(date)], fields: [shop, payer], target: { expense: x.id } })
  }

  for (const p of participants) {
    if (p.active === false) continue
    const name = personName(p.user, { fallback: 'Someone' })
    add({ key: `person:${p.user_id}`, group: 'people', title: name, date: null, meta: ['Person', p.role === 'organizer' && 'Organiser'], target: { space: 'people' } })
  }

  for (const n of notes) {
    const all = lines(n.content)
    add({
      key: `note:${n.id}`,
      group: 'notes',
      title: all[0] ?? 'Note',
      date: n.created_at.slice(0, 10),
      meta: ['Note', n.user ? personName(n.user, { fallback: 'Someone' }) : null, day(n.created_at.slice(0, 10))],
      hidden: all.slice(1),
      target: { space: 'today', notes: true },
    })
  }

  for (const a of actions) {
    add({ key: `todo:${a.id}`, group: 'todos', title: a.title, date: a.due_date, meta: ['To-do', a.completed_at && 'Done', day(a.due_date)], hidden: [a.notes], target: { open: `todo:${a.id}` } })
  }
  for (const c of checklists) {
    add({ key: `bring:${c.id}`, group: 'todos', title: c.title, date: null, meta: ['Bring list', c.done && 'Done'], target: { open: `bring:${c.id}` } })
  }

  // Labels only: a code or a password is not something to type into a search box, or to show in its results.
  for (const x of essentials) add({ key: `essential:${x.id}`, group: 'essentials', title: x.label, date: null, meta: ['Essentials'], target: { space: 'today' } })

  return out
}

export interface SearchMatches {
  group: SearchGroup
  results: SearchResult[]
}

const row = ({ key, group, title, meta, target, copy }: Entry): SearchResult => ({ key, group, title, meta, target, copy })

export function searchTrip(query: string, data: SearchData): SearchMatches[] {
  const words = queryWords(query)
  if (words.length === 0) return []
  const found: { entry: Entry; result: SearchResult; start: boolean; far: number }[] = []
  for (const entry of searchEntries(data)) {
    const haystack = plainText(entry.fields.join('\n'))
    if (!words.every((w) => haystack.includes(w))) continue
    const result = row(entry)
    // A word found only in something the row does not show: show that too, so the row says why it is there.
    const shown = plainText(`${result.title}\n${result.meta}`)
    const unseen = words.filter((w) => !shown.includes(w))
    if (unseen.length > 0) {
      const extra = (entry.hidden ?? []).find((f) => !!f && unseen.some((w) => plainText(f).includes(w)))
      if (extra) result.meta = join(result.meta, extra)
    }
    const far = entry.date ? Math.abs(diffDays(data.today, entry.date) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
    found.push({ entry, result, start: words.every((w) => startsAWord(haystack, w)), far })
  }
  found.sort((a, b) => Number(b.start) - Number(a.start) || a.far - b.far || a.result.title.localeCompare(b.result.title))
  return SEARCH_GROUPS.map((group) => ({ group, results: found.filter((f) => f.result.group === group).map((f) => f.result) })).filter((g) => g.results.length > 0)
}

/** The rows for keys remembered from earlier, in that order; what has since gone is left out. */
export function resultsFor(keys: ReadonlyArray<string>, data: SearchData): SearchResult[] {
  if (keys.length === 0) return []
  const byKey = new Map(searchEntries(data).map((e) => [e.key, e]))
  return keys.flatMap((k) => {
    const e = byKey.get(k)
    return e ? [row(e)] : []
  })
}
