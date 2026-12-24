import { loadView } from '../../../lib/queries/loadView'
import { useMemo } from 'react'
import { useTimeline } from '../../../lib/queries/useTimeline'
import { useSections, useVotes } from '../../../lib/queries/usePlanning'
import { useBookings } from '../../../lib/queries/useBookings'
import { useExpenses } from '../../../lib/queries/useExpenses'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useAuth } from '../../../hooks/useAuth'
import { inScopeHeadcount } from '../../people/lib/inScopePeople'
import { composePlanItems, type PlanItem } from './planItems'
import type { Booking } from '../../../lib/queries/useBookings'

export interface UsePlanItemsResult {
  items: PlanItem[]
  unlinkedBookings: Booking[]
  isLoading: boolean
  /** One of the five underlying queries has nothing to show and could not be read: never true while saved data is there (review 143 item 10). */
  failed: boolean
  /** Re-fires every underlying query — for a caller's "Retry" action on the error branch. */
  refetch: () => void
}

/**
 * Thin wrapper (plan §2 "under the hood"): fetches timeline events,
 * sections/options/votes, bookings, and confirmed-participant count, then
 * hands them to the pure `composePlanItems` function. All composition
 * logic lives in planItems.ts so it's independently unit-testable — this
 * hook only wires up React Query + useMemo.
 */
export function usePlanItems(tripId: string | undefined): UsePlanItemsResult {
  const { user } = useAuth()
  const eventsQuery = useTimeline(tripId)
  const sectionsQuery = useSections(tripId)
  const votesQuery = useVotes(tripId)
  const bookingsQuery = useBookings(tripId)
  const participantsQuery = useParticipants(tripId)
  const { data: trip } = useTrip(tripId)
  const { data: money } = useExpenses(tripId)

  const { data: events } = eventsQuery
  const { data: sections } = sectionsQuery
  const { data: votes } = votesQuery
  const { data: bookings } = bookingsQuery
  const { data: participants } = participantsQuery
  const view = loadView(eventsQuery, sectionsQuery, votesQuery, bookingsQuery, participantsQuery)

  // In-scope headcount (people/lib/inScopePeople): confirmed people when
  // RSVP tracking is on and anyone has confirmed, otherwise everyone still
  // "in" — flagged as an estimate so cost labels say so.
  const confirmationEnabled = trip?.confirmation_enabled === true
  const headcount = useMemo(() => inScopeHeadcount(participants || [], confirmationEnabled), [participants, confirmationEnabled])
  const confirmedCount = headcount.count
  const headcountIsEstimate = headcount.isEstimate

  const result = useMemo(
    () =>
      composePlanItems({
        events: events || [],
        sections: sections || [],
        votes: votes || [],
        bookings: bookings || [],
        confirmedCount,
        headcountIsEstimate,
        currentUserId: user?.id ?? null,
        trip: trip ?? null,
        expenses: money?.expenses,
        participantUserIds: (participants || []).map((p) => p.user_id),
        participants,
      }),
    [events, sections, votes, bookings, confirmedCount, headcountIsEstimate, user?.id, trip, money, participants]
  )

  return {
    items: result.items,
    unlinkedBookings: result.unlinkedBookings,
    isLoading: view === 'loading',
    failed: view === 'failed',
    refetch: () => {
      eventsQuery.refetch()
      sectionsQuery.refetch()
      votesQuery.refetch()
      bookingsQuery.refetch()
      participantsQuery.refetch()
    },
  }
}
