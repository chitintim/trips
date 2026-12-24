import { loadView } from '../../../lib/queries/loadView'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useTripPermissions } from '../../../hooks/useTripPermissions'
import { useBookings } from '../../../lib/queries/useBookings'
import { useParticipants } from '../../../lib/queries/useTrip'
import { useQuestionPasses, useSections, useVotes, type SectionWithOptions } from '../../../lib/queries/usePlanning'
import type { Trip } from '../../../types'
import { groupQuestions, type QuestionGroups } from './questionsModel'

export interface UseQuestionListResult {
  sections: SectionWithOptions[]
  groups: QuestionGroups<SectionWithOptions>
  /** Option ids with a live booking (QuestionCard's Booked state). */
  bookedOptionIds: ReadonlySet<string>
  isLoading: boolean
  failed: boolean
  refetch: () => void
}

/** Feeds Plan's Questions lens and its default-lens choice from the shared query cache. */
export function useQuestionList(trip: Trip): UseQuestionListResult {
  const { user } = useAuth()
  const { canManageTrip } = useTripPermissions(trip)
  const sectionsQuery = useSections(trip.id)
  const votesQuery = useVotes(trip.id)
  const participantsQuery = useParticipants(trip.id)
  const bookingsQuery = useBookings(trip.id)
  const passesQuery = useQuestionPasses(trip.id)

  const view = loadView(sectionsQuery, votesQuery, participantsQuery)

  const sections = useMemo(() => sectionsQuery.data ?? [], [sectionsQuery.data])
  const votes = votesQuery.data
  const participants = participantsQuery.data
  const bookings = bookingsQuery.data

  const bookedOptionIds = useMemo(() => {
    const ids = new Set<string>()
    for (const b of bookings ?? []) if (b.option_id && b.status !== 'cancelled') ids.add(b.option_id)
    return ids as ReadonlySet<string>
  }, [bookings])

  const passes = passesQuery.available ? passesQuery.passes : undefined
  const userId = user?.id ?? null

  // Nobody is asked anything on an archived trip.
  const readOnly = !!tripWriteState(trip).readOnly
  const grouped = useMemo(
    () =>
      groupQuestions({
        sections,
        userId,
        votes: votes ?? [],
        passes,
        participants: participants ?? [],
        trip,
        bookedOptionIds,
        canManage: canManageTrip,
      }),
    [sections, userId, votes, passes, participants, trip, bookedOptionIds, canManageTrip]
  )
  const groups = useMemo(() => (readOnly ? { ...grouped, needsAnswerCount: 0 } : grouped), [grouped, readOnly])

  return {
    sections,
    groups,
    bookedOptionIds,
    isLoading: view === 'loading',
    failed: view === 'failed',
    refetch: () => {
      sectionsQuery.refetch()
      votesQuery.refetch()
      participantsQuery.refetch()
    },
  }
}
