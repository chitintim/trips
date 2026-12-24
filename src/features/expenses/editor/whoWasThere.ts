/**
 * The quick ways of saying who an expense is for. Every one of them is only a change of the ticks on the form, which the person sees before anything is saved.
 */
import { getMyTravelEvents } from '../../people/lib/travelDetails'
import { formatDateShort } from '../../../lib/time/format'
import type { TimelineEvent } from '../../../types'
import type { ExpenseWithDetails } from '../../../lib/queries/useExpenses'
import type { ExpenseWizardDraft, SplitEntry } from './wizardState'

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

/** "Everyone going": the people a new expense starts with, and whoever is ticked but has left the trip (only their own chip takes them off). */
export function everyoneGoing(going: string[], ticked: string[], onTripNow: string[]): string[] {
  return [...going, ...ticked.filter((id) => !going.includes(id) && !onTripNow.includes(id))]
}

/** How the person's last plain expense here was split, when that is another set of people than the form's. */
export function lastTime(
  expenses: ReadonlyArray<Pick<ExpenseWithDetails, 'paid_by' | 'created_at' | 'splits' | 'line_items'>>,
  me: string,
  offered: string[],
  ticked: string[],
): { ids: string[]; patch: Partial<ExpenseWizardDraft> } | null {
  const last = expenses
    .filter((e) => e.paid_by === me && e.line_items.length === 0 && e.splits.length > 0)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
  const rows = last?.splits.filter((s) => offered.includes(s.user_id)) ?? []
  const ids = rows.map((s) => s.user_id)
  if (ids.length === 0 || sameSet(ids, ticked)) return null
  const shares: SplitEntry[] | null = rows.every((s) => s.split_type === 'shares') ? rows.map((s) => ({ userId: s.user_id, value: String(Number(s.shares ?? 1)) })) : null
  return { ids, patch: { participantIds: ids, ...(shares && { splitMode: 'shares', splitEntries: shares }) } }
}

/** A line of names this long or longer is said short (long small text is hard to read). */
const NAMES_TOO_LONG = 120
const joined = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`)

/** "You, Jun, Elif and Tom"; a long list is "You, Jun, Elif and 5 more" (the split itself shows everybody). */
export function namesList(ids: string[], me: string, nameOf: (id: string) => string, mine = 'You'): string {
  const words = [...ids].sort((a, b) => Number(b === me) - Number(a === me)).map((id) => (id === me ? mine : nameOf(id)))
  let said = joined(words)
  for (let shown = 3; said.length >= NAMES_TOO_LONG && shown > 0; shown--) {
    if (shown < words.length - 1) said = joined([...words.slice(0, shown), `${words.length - shown} more`])
  }
  return said
}

/** Who is asking about whom, and about which trip. */
export interface AskedAbout {
  /** The person filling in the form: never asked about themselves. */
  me: string
  /** Never asked about: they paid. */
  payer: string
  /** Who has already been asked about on this form. */
  answered?: string[]
  start: string | null
  end: string | null
  /** The trip's dates are still being chosen: nobody's travel can be read against them. */
  undecided: boolean
}

/**
 * Somebody ticked who, by their own travel details, was not there on the day, and has not been asked about.
 * Only for money spent ON the trip: anything paid before it (a deposit) or after it is for everybody, and so is a trip with no dates yet.
 */
export function notThereOn(events: TimelineEvent[], date: string, ticked: string[], about: AskedAbout): { userId: string; words: (name: string) => string } | null {
  const { me, payer, answered = [], start, end, undecided } = about
  if (undecided || !start || !end || date < start || date > end) return null
  for (const userId of ticked) {
    if (userId === me || userId === payer || answered.includes(userId)) continue
    const { arrival, departure } = getMyTravelEvents(events, userId)
    if (arrival?.event_date && date < arrival.event_date) return { userId, words: (name) => `${name}'s travel says they arrive on ${formatDateShort(arrival.event_date)}, after this. Were they part of it?` }
    if (departure?.event_date && date > departure.event_date) return { userId, words: (name) => `${name}'s travel says they left on ${formatDateShort(departure.event_date)}, before this. Were they part of it?` }
  }
  return null
}

/** "They were part of it": they stay ticked and are not asked about again. */
export const partOfItPatch = (draft: Pick<ExpenseWizardDraft, 'leftOutAsked'>, userId: string): Partial<ExpenseWizardDraft> => ({
  leftOutAsked: [...(draft.leftOutAsked ?? []), userId],
})

/** What "Leave Sam out" does to the form. */
export const leaveOutPatch = (draft: Pick<ExpenseWizardDraft, 'participantIds' | 'leftOutAsked'>, userId: string): Partial<ExpenseWizardDraft> => ({
  participantIds: draft.participantIds.filter((id) => id !== userId),
  leftOutAsked: [...(draft.leftOutAsked ?? []), userId],
})

/** One tap of − or +: halves below 2, whole shares above, never below a half (a share of 0 is counted as 1). */
export function stepShares(current: number, by: 1 | -1): number {
  const step = (by > 0 ? current < 2 : current <= 2) ? 0.5 : 1
  return Math.max(0.5, Math.round((current + by * step) * 100) / 100)
}

/** 0.5 is "½", spoken as "half". */
export function sharesShown(value: string): { text: string; spoken: string } {
  const n = Number(value)
  if (!Number.isFinite(n) || n % 1 !== 0.5) return { text: value, spoken: value }
  const whole = Math.floor(n)
  return { text: whole ? `${whole}½` : '½', spoken: whole ? `${whole} and a half` : 'half' }
}
