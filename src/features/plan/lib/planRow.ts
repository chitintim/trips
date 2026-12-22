/** The second line of a row on Days: a warning on its own line, and under it the facts, which a warning never hides. */
import { CATEGORY_CONFIG } from '../../timeline/lib/categoryConfig'
import { readableTitle } from '../../../lib/readableTitle'
import type { IconName } from '../../../components/ui'
import type { TimelineEventCategory } from '../../../types'

const isCategory = (value: string): value is TimelineEventCategory => value in CATEGORY_CONFIG

/** "Flight", "Dining". Activity, Free time and Other say nothing a title does not, so they are left out. */
export function kindWord(category: string | null | undefined): string | null {
  if (!category || !isCategory(category) || category === 'activity' || category === 'free_time' || category === 'other') return null
  return CATEGORY_CONFIG[category].label
}

/** What an option's question was about, for an item that has no kind of its own. */
const SECTION_KIND: Record<string, TimelineEventCategory> = { accommodation: 'accommodation', transport: 'transport', flights: 'flight', activities: 'activity' }

/** The icon that fills the time column of a row with no time and no date. */
export function kindIcon(category: string | null | undefined, sectionType?: string | null): IconName {
  const kind = category && isCategory(category) ? category : (sectionType ? SECTION_KIND[sectionType] : undefined)
  return CATEGORY_CONFIG[kind ?? 'activity'].icon
}

export function clashText(titles: readonly string[]): string {
  if (titles.length === 0) return 'Clashes with something else'
  const first = readableTitle(titles[0]).text
  return titles.length === 1 ? `Clashes with ${first}` : `Clashes with ${first} and ${titles.length - 1} more`
}

export interface PlanRowInput {
  category?: string | null
  cancelled?: boolean
  timeClash?: boolean
  clashesWith?: readonly string[]
  checkDate?: boolean
  /** "Until 21:30". */
  end?: string | null
  /** A travel leg's "Sets off ... lands next day". */
  subline?: string | null
  where?: string | null
}

export interface PlanRowLines {
  warning: { text: string; tone: 'danger' | 'warn' } | null
  facts: Array<{ text: string; warn?: boolean }>
}

export function planRowLines({ category, cancelled = false, timeClash = false, clashesWith = [], checkDate = false, end, subline, where }: PlanRowInput): PlanRowLines {
  const facts: PlanRowLines['facts'] = []
  const kind = kindWord(category)
  if (kind) facts.push({ text: kind })
  if (checkDate) facts.push({ text: 'Check the date', warn: true })
  for (const text of [end, subline, where]) if (text) facts.push({ text })
  const warning = cancelled
    ? ({ text: 'Booking cancelled, needs rebooking', tone: 'danger' } as const)
    : timeClash
      ? ({ text: clashText(clashesWith), tone: 'warn' } as const)
      : null
  return { warning, facts }
}
