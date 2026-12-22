import { useMemo } from 'react'
import { Button, Card, useToast } from '../../../components/ui'
import { useOptimisticUpdateTrip, useParticipants } from '../../../lib/queries/useTrip'
import { useSections, useVotes, useUpdateSection } from '../../../lib/queries/usePlanning'
import { useTripActivityLog } from '../../organizer'
import { parseDatesPending, computeDatePollWinner, isDatePollClosed, mergeChaseSettingsJson, TRIP_DATES_SECTION_TITLE } from '../lib/datePoll'
import { buildDecisionMetadata, readDecidedOptionId } from '../../decisions/lib/closeDecision'
import type { Trip } from '../../../types'

export interface SetDatesFromWinnerCardProps {
  trip: Trip
}

function formatRange(start: string, end: string): string {
  const s = new Date(start + 'T00:00:00')
  const e = new Date(end + 'T00:00:00')
  return `${s.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${e.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

/**
 * Organizer card shown once the "Trip dates" poll has closed while
 * chase_settings.dates_pending is still set (UX_REDESIGN Part 2): one tap
 * sets the trip's real start/end from the winning range and clears the
 * pending flag.
 */
export function SetDatesFromWinnerCard({ trip }: SetDatesFromWinnerCardProps) {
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
    const s =
      sections.find((sec) => sec.id === pending.sectionId) ??
      sections.find((sec) => sec.title === TRIP_DATES_SECTION_TITLE) ??
      null
    // No winner until the roster is in: it decides whose answers count.
    if (!s || !participants || !isDatePollClosed(s)) return { section: s, winner: null }
    return { section: s, winner: computeDatePollWinner(s, votes, participants) }
  }, [pending.pending, pending.sectionId, sections, votes, participants])

  if (!pending.pending || !section || !winner) return null

  const apply = async () => {
    try {
      // Record the decision FIRST (close + stamp in one write) so a failure
      // here aborts before the trip dates change, and a later failure on the
      // trip update can never leave a closed poll with no recorded winner.
      // An organizer's existing stamp (explicit tie-break) is what `winner`
      // already resolved to, so re-stamping it is a no-op.
      if (section.status !== 'completed' || readDecidedOptionId(section.metadata) !== winner.optionId) {
        await updateSection.mutateAsync({
          id: section.id,
          update: {
            status: 'completed',
            metadata: buildDecisionMetadata(section.metadata, { decided_option_id: winner.optionId }),
          },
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
      showToast({ type: 'success', message: 'Trip dates set', description: formatRange(winner.range.start, winner.range.end) })
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't set the trip dates", description: (err as Error).message })
    }
  }

  return (
    <Card variant="flat">
      <Card.Content className="py-3 space-y-2">
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">🗓️ The dates question has closed</h3>
        <p className="text-sm text-[var(--text-secondary)]">
          Winning dates: <span className="font-medium text-[var(--text-primary)]">{formatRange(winner.range.start, winner.range.end)}</span>
          {winner.votes > 0 ? ` (${winner.votes} ${winner.votes === 1 ? 'answer' : 'answers'})` : ' (no answers yet — earliest date choice)'}
        </p>
        <Button size="sm" onClick={apply} isLoading={updateTrip.isPending || updateSection.isPending}>
          Set trip dates from winner
        </Button>
      </Card.Content>
    </Card>
  )
}
