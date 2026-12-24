import { loadView } from '../../../lib/queries/loadView'
import { tripWriteState } from '../../trip-lifecycle/lib/tripWritable'
import { useTripToday } from '../../../lib/time'
import { useMemo } from 'react'
import { useAuth } from '../../../hooks/useAuth'
import { useParticipants, useTrip } from '../../../lib/queries/useTrip'
import { useActions, useSectionVoters } from '../../../lib/queries/useActions'
import { useSections } from '../../../lib/queries/usePlanning'
import { useChecklists } from '../../../lib/queries/useChecklists'
import { isTripFinished } from '../../../lib/answers/answers'
import { holdReason } from '../../../lib/todos/heldTodos'
import { countsTowardActions } from './actionStatus'
import { buildTodoViews, groupTodos } from './todoModel'

/**
 * The To-dos sheet's grouped model (Yours / Everyone / With others / Up for
 * grabs / Done), built once so the sheet and Today's "All to-dos (N open)"
 * footer can never disagree about what is on the list.
 */
export function useTodoGroups(tripId: string) {
  const { user } = useAuth()
  const tripQuery = useTrip(tripId)
  const participantsQuery = useParticipants(tripId)
  const { data: trip } = tripQuery
  const { data: participants } = participantsQuery
  const actionsQuery = useActions(tripId)
  const { data: actions } = actionsQuery
  const checklistsQuery = useChecklists(tripId)
  const { data: checklists } = checklistsQuery
  const { data: sections } = useSections(tripId)
  const sectionVoters = useSectionVoters(tripId)
  const today = useTripToday(trip)
  const view = loadView(tripQuery, participantsQuery, actionsQuery, checklistsQuery)

  const finished = trip ? isTripFinished(trip) : false
  const myParticipant = (participants ?? []).find((p) => p.user_id === user?.id)
  const isParticipant = !!myParticipant && countsTowardActions(myParticipant)
  const closedSectionIds = useMemo(() => new Set((sections ?? []).filter((s) => s.status === 'completed').map((s) => s.id)), [sections])

  const views = useMemo(
    () =>
      buildTodoViews({
        actions: actions ?? [],
        checklists: checklists ?? [],
        participants: participants ?? [],
        userId: user?.id,
        trip,
        sectionVoters,
        closedSectionIds,
        finished,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [actions, checklists, participants, user?.id, trip, sectionVoters, closedSectionIds, finished, today]
  )
  const groups = useMemo(() => groupTodos(views, { userId: user?.id, finished, viewerInScope: isParticipant }), [views, user?.id, finished, isParticipant])

  // To-dos wait for the reply to "Are you coming?" (lib/todos/heldTodos). Asked from the trip and its people alone, so the sheet can never
  // show a list, or the word "overdue", before it knows.
  // Nobody can reply on an archived trip, so nothing there is waiting for a reply.
  const archived = !!tripWriteState(trip).readOnly
  const reason = !archived && !!trip && !!participants && !!user ? holdReason({ trip, participants }, user.id) : null
  const holding = reason === 'reply'
  const waitingFor = reason && reason !== 'reply' ? reason : null

  return {
    holding,
    /** On the waitlist or not sure: only the to-dos for everyone wait. */
    waitingFor,
    views,
    groups,
    finished,
    /** Read-only for everyone: the sheet shows the list but changes nothing. */
    archived,
    isParticipant,
    today,
    isLoading: view === 'loading',
    /** Nothing to show and no way to read it: never true over saved data. */
    failed: view === 'failed',
  }
}
