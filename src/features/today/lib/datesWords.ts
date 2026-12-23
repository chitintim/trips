/** The "Trip dates" question, in words: what Today says while it is open, and what somebody had answered once it is decided. Pure. */
import { formatDateRange, formatInstantDay } from '../../../lib/time/format'
import type { SectionWithOptions, OptionVote } from '../../../lib/queries/usePlanning'
import type { Json } from '../../../types/database.types'
import { TRIP_DATES_SECTION_TITLE, isDatePollClosed, optionDateRange, parseDatesPending } from './datePoll'

function datesSection(sections: ReadonlyArray<SectionWithOptions>, sectionId: string | null): SectionWithOptions | null {
  return (
    sections.find((s) => s.id === sectionId) ??
    sections.find((s) => (s.options ?? []).some((o) => optionDateRange(o.metadata))) ??
    sections.find((s) => s.title === TRIP_DATES_SECTION_TITLE) ??
    null
  )
}

/** While the dates question is pending: "2 options, answers by Fri 15 Jan". Null once the dates are set (or were never asked). */
export function datesUndecided(chaseSettings: Json | null | undefined, sections: ReadonlyArray<SectionWithOptions>, tripZone: string): { line: string | null } | null {
  const pending = parseDatesPending(chaseSettings)
  if (!pending.pending) return null
  const section = datesSection(sections, pending.sectionId)
  if (!section) return { line: null }
  const n = (section.options ?? []).filter((o) => o.status !== 'cancelled').length
  const by = section.vote_deadline && !isDatePollClosed(section) ? `answers by ${formatInstantDay(section.vote_deadline, tripZone)}` : null
  return { line: [n > 0 ? `${n} ${n === 1 ? 'option' : 'options'}` : null, by].filter(Boolean).join(', ') || null }
}

/**
 * "You said 24–31 Jan works for you.": the trip's dates were decided by a question, and this person had said those dates work. It only reminds them; it
 * never replies for them.
 */
export function datesYouSaid(
  trip: { start_date: string; end_date: string; chase_settings?: Json | null },
  sections: ReadonlyArray<SectionWithOptions>,
  votes: ReadonlyArray<OptionVote>,
  userId: string | undefined
): string | null {
  if (!userId || parseDatesPending(trip.chase_settings).pending) return null
  const section = datesSection(sections, null)
  if (!section || !isDatePollClosed(section)) return null
  const chosen = (section.options ?? []).find((o) => {
    const range = optionDateRange(o.metadata)
    return range?.start === trip.start_date && range.end === trip.end_date
  })
  if (!chosen || !votes.some((v) => v.option_id === chosen.id && v.user_id === userId)) return null
  return `You said ${formatDateRange(trip.start_date, trip.end_date).replace(/ \d{4}$/, '')} works for you.`
}
