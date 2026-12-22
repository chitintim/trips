import { useMemo } from 'react'
import { useToast } from '../../../components/ui'
import { formatDateRange } from '../../../lib/time'
import { useOptimisticUpdateTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useSections, useVotes, useUpdateSection } from '../../../lib/queries/usePlanning'
import { useTripActivityLog } from '../../organizer'
import { buildDecisionMetadata, readDecidedOptionId } from '../../decisions/lib/closeDecision'
import { parseDatesPending, computeDatePollWinner, isDatePollClosed, mergeChaseSettingsJson, TRIP_DATES_SECTION_TITLE } from './datePoll'
import type { Trip } from '../../../types'

/**
 * Once the "Trip dates" question has closed while chase_settings.dates_pending is still set: the winning range, and `apply`, which sets the trip's real
 * start and end from it and clears the pending flag. Null until there is something to set.
 */
export function useDatesWinner(trip: Trip) {
  const { showToast } = useToast()
  const { data: sections = [] } = useSections(trip.id)
  const { data: votes = [] } = useVotes(trip.id)
  const { data: participants } = useParticipants(trip.id)
  const updateTrip = useOptimisticUpdateTrip(trip.id)
  const updateSection = useUpdateSection(trip.id)
  const logActivity = useTripActivityLog(trip.id)

  const pending = parseDatesPending(trip.chase_settings)

  const { section, winner } = useMemo(() => {
    if (!pending.pending) return { section: null, winner: null }
    const s = sections.find((sec) => sec.id === pending.sectionId) ?? sections.find((sec) => sec.title === TRIP_DATES_SECTION_TITLE) ?? null
    // No winner until the roster is in: it decides whose answers count.
    if (!s || !participants || !isDatePollClosed(s)) return { section: s, winner: null }
    return { section: s, winner: computeDatePollWinner(s, votes, participants) }
  }, [pending.pending, pending.sectionId, sections, votes, participants])

  if (!pending.pending || !section || !winner) return null

  const apply = async () => {
    try {
      // Record the decision FIRST (close + stamp in one write) so a failure here aborts before the trip dates change, and a later failure on the trip
      // update can never leave a closed question with no recorded winner. An organiser's existing stamp (explicit tie-break) is what `winner` already
      // resolved to, so re-stamping it is a no-op.
      if (section.status !== 'completed' || readDecidedOptionId(section.metadata) !== winner.optionId) {
        await updateSection.mutateAsync({
          id: section.id,
          update: { status: 'completed', metadata: buildDecisionMetadata(section.metadata, { decided_option_id: winner.optionId }) },
        })
      }
      await updateTrip.mutateAsync({
        start_date: winner.range.start,
        end_date: winner.range.end,
        chase_settings: mergeChaseSettingsJson(trip.chase_settings, { dates_pending: null, dates_section_id: null }),
      })
      logActivity({
        verb: 'poll_closed',
        entity: { type: 'section', id: section.id, label: TRIP_DATES_SECTION_TITLE },
        metadata: { winner_start: winner.range.start, winner_end: winner.range.end },
      })
      showToast({ type: 'success', message: 'Trip dates set', description: formatDateRange(winner.range.start, winner.range.end) })
      return true
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't set the trip dates", description: (err as Error).message })
      return false
    }
  }

  return {
    dates: formatDateRange(winner.range.start, winner.range.end),
    votes: winner.votes,
    apply,
    pending: updateTrip.isPending || updateSection.isPending,
  }
}
