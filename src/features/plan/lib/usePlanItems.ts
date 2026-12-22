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
  /** True when any of the five underlying queries failed (UPGRADE_MASTER_PLAN.md audit item 2: previously only isLoading was surfaced, so a network failure silently rendered as "nothing on the plan yet"). */
  isError: boolean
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

  const { data: events, isLoading: eventsLoading, isError: eventsError } = eventsQuery
  const { data: sections, isLoading: sectionsLoading, isError: sectionsError } = sectionsQuery
  const { data: votes, isLoading: votesLoading, isError: votesError } = votesQuery
  const { data: bookings, isLoading: bookingsLoading, isError: bookingsError } = bookingsQuery
  const { data: participants, isLoading: participantsLoading, isError: participantsError } = participantsQuery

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
    isLoading: eventsLoading || sectionsLoading || votesLoading || bookingsLoading || participantsLoading,
    isError: eventsError || sectionsError || votesError || bookingsError || participantsError,
    refetch: () => {
      eventsQuery.refetch()
      sectionsQuery.refetch()
      votesQuery.refetch()
      bookingsQuery.refetch()
      participantsQuery.refetch()
    },
  }
}
